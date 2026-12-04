import type { Browser, BrowserContext } from 'playwright';
import { CRAWLER_UA, type CrawlerIdentity } from './http.js';
import { assertPublicUrl } from './address-guard.js';
import { classifyStatus } from './failure.js';
import type { FailureKind } from './failure.js';

/**
 * The browser channel: the last resort, and built to stay that way.
 *
 * The politeness contract puts a headless browser behind an e-bulletin and a
 * structured endpoint, and requires showing that neither was possible before
 * reaching for one. That has been shown for the sources that use this - measured
 * 2026-09-12, their announcement lists arrive by script after load and there is
 * no feed, no sitemap and no JSON endpoint behind them.
 *
 * ---------------------------------------------------------------------------
 * Why a page load is not one request, and what is done about it
 * ---------------------------------------------------------------------------
 *
 * `politeFetch` takes one domain lease and charges one request against the day's
 * budget. A plain fetch earns that: it makes exactly one request. A browser does
 * not - opening a government homepage pulls fifty or more assets, and charging
 * one lease for fifty requests would make the whole politeness ledger a
 * fiction, on precisely the hosts there is most reason to be careful with.
 *
 * So everything that is not needed to produce the list is refused before it
 * leaves: images, fonts, media, stylesheets, analytics. What remains is the
 * document and the scripts that render it, which is usually three to six
 * requests rather than fifty. The count comes back with the result so the ledger
 * records what actually happened instead of what we hoped.
 *
 * The identity is the same as everywhere else - the real Chrome UA we run,
 * with `From` and `X-Crawler-Info` carrying who we are (red line #4). A browser
 * that announced itself differently from our plain fetches would be a second
 * identity to the same institution, which is the opposite of the point.
 */

/** Subresources a list page does not need us to download. */
const BLOCKED_RESOURCE_TYPES = new Set(['image', 'font', 'media', 'stylesheet']);

/**
 * Third parties a government page loads that have nothing to do with the
 * document. Blocked by host rather than by type: these arrive as scripts, and
 * scripts are the one kind we have to allow.
 */
const BLOCKED_HOSTS = [
  'google-analytics.com',
  'googletagmanager.com',
  'doubleclick.net',
  'facebook.net',
  'hotjar.com',
  'yandex.ru',
  'clarity.ms',
];

export interface BrowserRenderOptions {
  identity: CrawlerIdentity;
  timeoutMs?: number;
  /**
   * A selector that proves the list arrived.
   *
   * Waiting for the network to go quiet is not the same question and gives the
   * wrong answer on both sides: a page with a polling widget never goes quiet,
   * and a page that fails to load its list goes quiet immediately. Waiting for
   * the thing we came for is the only wait that means anything.
   */
  waitForSelector?: string;
  /** Extra settle time after the selector appears, for lists that fill in rows. */
  settleMs?: number;
}

export interface BrowserRenderOutcome {
  ok: boolean;
  status: number | undefined;
  /** The DOM after scripts ran, serialised. */
  html: string | undefined;
  failureKind: FailureKind | undefined;
  durationMs: number;
  finalUrl: string;
  /**
   * How many requests this page load actually made, after blocking.
   *
   * Recorded because the politeness ledger has to be true. A page that turns out
   * to make thirty requests is a page whose adapter needs another look, and
   * without this number nobody would ever find out.
   */
  requestCount: number;
  /**
   * Requests the page tried to make somewhere we do not go - a script calling
   * a private address. Non-zero on a government page is worth a person's look.
   */
  blockedRequests?: number;
}

/**
 * A browser kept alive across page loads.
 *
 * Launching Chromium costs about a second and a hundred megabytes. Doing it per
 * page would make the browser channel slow enough that somebody would be tempted
 * to raise concurrency to compensate - which is the one thing the contract does
 * not allow. So it is launched once, lazily, and closed when the worker stops.
 *
 * The context is recreated per page rather than shared, because a context
 * carries cookies and storage: one institution's session state must not travel
 * to the next, and a list page that behaves differently on a second visit
 * because of a cookie we kept is a bug nobody will reproduce.
 */
export interface BrowserPool {
  render(url: string, options: BrowserRenderOptions): Promise<BrowserRenderOutcome>;
  close(): Promise<void>;
}

export interface BrowserPoolOptions {
  /** Injected in tests, and by anything that wants to supply its own Chromium. */
  launch?: () => Promise<Browser>;
  /**
   * Where the page's requests may go. Defaults to the same public-internet rule
   * as every plain fetch; tests that serve pages from 127.0.0.1 pass their own.
   */
  addressGuard?: (url: string) => Promise<void>;
}

export function createBrowserPool(options: BrowserPoolOptions = {}): BrowserPool {
  let browser: Browser | null = null;
  let launching: Promise<Browser> | null = null;

  async function ensureBrowser(): Promise<Browser> {
    if (browser?.isConnected()) return browser;
    // Guarded against concurrent callers: two passes starting at once must not
    // launch two browsers and leak one.
    launching ??= (async () => {
      if (options.launch) return options.launch();
      const { chromium } = await import('playwright');
      return chromium.launch({
        args: [
          // Government sites on shared hosting sometimes serve incomplete
          // certificate chains - resmigazete.gov.tr does, which is why the
          // whole project runs with --use-system-ca. The browser needs the
          // same tolerance or it fails at TLS on a site that works.
          '--disable-dev-shm-usage',
        ],
      });
    })();
    browser = await launching;
    launching = null;
    return browser;
  }

  return {
    async render(url, opts): Promise<BrowserRenderOutcome> {
      const started = Date.now();
      let context: BrowserContext | null = null;
      let requestCount = 0;
      let blockedRequests = 0;

      try {
        const instance = await ensureBrowser();
        context = await instance.newContext({
          userAgent: CRAWLER_UA,
          locale: 'tr-TR',
          extraHTTPHeaders: {
            From: opts.identity.contactEmail,
            'X-Crawler-Info': opts.identity.infoUrl,
            'Accept-Language': 'tr-TR,tr;q=0.9',
          },
          // A real viewport: some lists render nothing at 0x0, and a page that
          // decides it is on a phone may serve a different list.
          viewport: { width: 1366, height: 900 },
        });

        const page = await context.newPage();

        // Where the page's own requests may go, decided once per host. A page is
        // code we did not write, running on our machine: a defaced one could
        // point a script at the metadata service or the local network, and the
        // browser would oblige. Same rule as every plain fetch (address-guard.ts).
        const hostVerdicts = new Map<string, Promise<boolean>>();
        const mayReach = (requestUrl: string): Promise<boolean> => {
          const key = safeHost(requestUrl);
          let verdict = hostVerdicts.get(key);
          if (!verdict) {
            verdict = (options.addressGuard ?? assertPublicUrl)(requestUrl).then(
              () => true,
              () => false,
            );
            hostVerdicts.set(key, verdict);
          }
          return verdict;
        };

        await page.route('**/*', async (route) => {
          const request = route.request();
          const type = request.resourceType();
          const host = safeHost(request.url());

          if (BLOCKED_RESOURCE_TYPES.has(type) || BLOCKED_HOSTS.some((h) => host.endsWith(h))) {
            await route.abort();
            return;
          }
          if (!(await mayReach(request.url()))) {
            blockedRequests += 1;
            await route.abort('blockedbyclient');
            return;
          }
          requestCount += 1;
          await route.continue();
        });

        const timeout = opts.timeoutMs ?? 30_000;
        const response = await page.goto(url, { timeout, waitUntil: 'domcontentloaded' });
        const status = response?.status();

        const failureKind = status === undefined ? 'connection' : classifyStatus(status) ?? undefined;
        if (failureKind) {
          return {
            ok: false, status, html: undefined, failureKind,
            durationMs: Date.now() - started, finalUrl: page.url(), requestCount, blockedRequests,
          };
        }

        if (opts.waitForSelector) {
          try {
            await page.waitForSelector(opts.waitForSelector, { timeout });
          } catch {
            // The page loaded and the list never appeared. Returned as HTML
            // anyway so the caller's own parse gate decides: it knows what a
            // maintenance notice looks like on this institution's site and this
            // module deliberately does not.
          }
        }
        if (opts.settleMs) await page.waitForTimeout(opts.settleMs);

        const html = await page.content();
        return {
          ok: true, status, html, failureKind: undefined,
          durationMs: Date.now() - started, finalUrl: page.url(), requestCount, blockedRequests,
        };
      } catch (error) {
        const timedOut = error instanceof Error && /timeout/i.test(error.message);
        return {
          ok: false, status: undefined, html: undefined,
          failureKind: timedOut ? 'timeout' : 'connection',
          durationMs: Date.now() - started, finalUrl: url, requestCount, blockedRequests,
        };
      } finally {
        // Always, even on the error path. A leaked context is a leaked renderer
        // process, and a worker that runs for a week would end up holding a
        // hundred of them.
        await context?.close().catch(() => {});
      }
    },

    async close() {
      const instance = browser;
      browser = null;
      await instance?.close().catch(() => {});
    },
  };
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}
