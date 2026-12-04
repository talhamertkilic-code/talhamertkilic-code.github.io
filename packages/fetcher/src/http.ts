import { classifyStatus, parseRetryAfter, type FailureKind } from './failure.js';
import type { Dispatcher } from 'undici';
import {
  assertPublicUrl,
  BlockedAddressError,
  isBlockedAddressError,
  publicOnlyDispatcher,
  UnresolvableHostError,
} from './address-guard.js';

/**
 * Polite HTTP fetching.
 *
 * Every request the system makes to an institution goes through here, so the
 * politeness contract is enforced in one place rather than trusted to each
 * adapter. An adapter cannot accidentally skip it, because it has no other way
 * to reach the network.
 */

/**
 * The identity headers.
 *
 * Measured on 2026-09-07: putting a bot name in the User-Agent makes
 * resmigazete.gov.tr's WAF drop the request outright (timeout), while the same
 * request with a plain Chrome UA plus these headers returns 200 in under a fifth
 * of a second. We really are running Chromium, so the UA is not a lie - the
 * identity travels here instead, alongside a published page at X-Crawler-Info
 * that says who we are and how to make us stop.
 */
export interface CrawlerIdentity {
  contactEmail: string;
  infoUrl: string;
}

/**
 * A genuine current Chrome UA. Not a disguise - it is what we run.
 *
 * Exported because robots.txt matching needs the string we actually send. A
 * robots check performed against a different agent than the request carries is
 * not a check at all: a site could address us specifically and we would answer
 * against the wildcard group.
 */
export const CRAWLER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

/**
 * The headers that say who we are. No caller may replace them.
 *
 * They are red line #4 in code form: the identity travels in `From` and
 * `X-Crawler-Info`, and the User-Agent is the one we actually run. An
 * institution that wants us to stop has to be able to read who we are on every
 * request, so these are applied last and anything a caller passes under the
 * same names - in any letter case - is dropped rather than merged.
 *
 * Case matters in the second way too. Header names are case-insensitive, so a
 * caller's `user-agent` next to our `User-Agent` would not replace it - it would
 * be sent as well, and most stacks join the two into one comma-separated value
 * that is neither.
 */
const IDENTITY_HEADERS = new Set(['user-agent', 'from', 'x-crawler-info']);

export function buildHeaders(identity: CrawlerIdentity, extra: Record<string, string> = {}): Record<string, string> {
  const allowed = Object.fromEntries(
    Object.entries(extra).filter(([name]) => !IDENTITY_HEADERS.has(name.toLowerCase())),
  );
  return {
    Accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8',
    'Accept-Language': 'tr-TR,tr;q=0.9',
    ...allowed,
    'User-Agent': CRAWLER_UA,
    From: identity.contactEmail,
    'X-Crawler-Info': identity.infoUrl,
  };
}

export interface FetchOutcome {
  ok: boolean;
  status: number | undefined;
  /** Raw bytes: the caller decodes, because the charset is source-specific. */
  body: Uint8Array | undefined;
  contentType: string | undefined;
  failureKind: FailureKind | undefined;
  retryAfterMs: number | undefined;
  durationMs: number;
  /** Where we ended up, when redirected. */
  finalUrl: string;

  /**
   * The server's own change validators, returned so the caller can send them
   * back next time.
   *
   * These are what makes checking often affordable. A source we may only ask
   * about every four hours - because each ask costs a full page - is a source
   * that can hide a publication for four hours. A source that answers `304 Not
   * Modified` costs the institution a few hundred bytes, so we can ask every
   * hour and still be a lighter visitor than we were before. The polling rhythm
   * is set by the price of looking, and this is the price of looking.
   */
  etag: string | undefined;
  lastModified: string | undefined;
}

export interface PoliteFetchOptions {
  identity: CrawlerIdentity;
  timeoutMs?: number;
  /**
   * POST, for institutions whose public data sits behind a search endpoint
   * rather than a page.
   *
   * Still "fetch this politely" and nothing more: this module does not know
   * what the body means. Measured 2026-09-12 on the Anayasa Mahkemesi's decision
   * database - its list and its decision texts are both answers to a POST, and
   * the alternative was a headless browser that, loading one decision page, fired
   * ten API calls in a few seconds and was rate limited on the spot.
   */
  method?: 'GET' | 'POST';
  body?: string;
  contentType?: string;
  /**
   * Headers an institution's own client sends and its server expects.
   *
   * Measured 2026-09-12 on TÜİK's data portal: `/api/tr/press/latest` answers a
   * plain request with a 404 and the same request carrying the portal's own
   * `X-Requested-With: XMLHttpRequest` with the list. That is the API's contract,
   * not a disguise, and it is the only kind of header this is for. Identity
   * headers cannot be set here (see `buildHeaders`).
   */
  headers?: Record<string, string>;
  /** Conditional request headers, when the source supports them. */
  ifNoneMatch?: string | undefined;
  ifModifiedSince?: string | undefined;
  fetchImpl?: typeof fetch;
  /**
   * Where a request may go. See `address-guard.ts`.
   *
   * On by default for real requests. Off by default when `fetchImpl` is
   * injected, because a test's fake server answers for hostnames that are never
   * resolved and must not be: tests do not touch the network, DNS included. A
   * test of the guard itself passes one in.
   */
  addressGuard?: ((url: string) => Promise<void>) | false;
  /**
   * The connection pool. Whenever the address guard is on, requests go through
   * one whose sockets refuse private addresses at connect time - the check a DNS
   * answer cannot change between checking and connecting. Injected in tests.
   */
  dispatcher?: Dispatcher;
  /**
   * The most we will read from one response. 50 MB by default.
   *
   * Nothing an institution publishes for us is near it - the largest seen is a
   * 14 MB announcement list - and without a ceiling one endless or enormous
   * answer is enough to exhaust the worker's memory and stop every source.
   */
  maxBytes?: number;
}

/** Hops before a chain of redirects is treated as broken. */
const MAX_REDIRECTS = 5;

const DEFAULT_MAX_BYTES = 50 * 1024 * 1024;

/**
 * One request, with identity attached and failures classified.
 *
 * Deliberately does not decide *whether* the request is allowed - that is the
 * politeness gate's job, and separating them keeps this function testable
 * against a fake server without a database.
 */
export async function fetchOnce(url: string, options: PoliteFetchOptions): Promise<FetchOutcome> {
  const doFetch = options.fetchImpl ?? fetch;
  const guard =
    options.addressGuard === false
      ? null
      : options.addressGuard ?? (options.fetchImpl ? null : (u: string) => assertPublicUrl(u));
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const dispatcher = options.dispatcher ?? (guard ? publicOnlyDispatcher() : undefined);
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 30_000);

  const headersFor = (contentType: string | undefined) =>
    buildHeaders(options.identity, {
      ...(options.headers ?? {}),
      ...(options.ifNoneMatch ? { 'If-None-Match': options.ifNoneMatch } : {}),
      ...(options.ifModifiedSince ? { 'If-Modified-Since': options.ifModifiedSince } : {}),
      ...(contentType ? { 'Content-Type': contentType } : {}),
      // A JSON endpoint asked for with an HTML Accept header sometimes answers with
      // an error page. Say what we want when we know.
      ...(contentType?.includes('json') ? { Accept: 'application/json' } : {}),
    });

  let currentUrl = url;
  let method = options.method ?? 'GET';
  let body = options.body;
  let contentType = options.contentType;

  const failure = (
    failureKind: FailureKind,
    status: number | undefined = undefined,
    extra: { contentType?: string | undefined; retryAfterMs?: number | undefined } = {},
  ): FetchOutcome => ({
    ok: false, status, body: undefined, contentType: extra.contentType,
    failureKind, retryAfterMs: extra.retryAfterMs, durationMs: Date.now() - started,
    finalUrl: currentUrl, etag: undefined, lastModified: undefined,
  });

  try {
    // Redirects are followed here, one hop at a time, rather than by fetch -
    // so that every hop passes the same address check as the first. A public
    // URL answering "302 → http://169.254.169.254/" is exactly the request the
    // check exists to refuse, and automatic following would have made it.
    for (let hop = 0; ; hop += 1) {
      if (guard) await guard(currentUrl);

      const init: RequestInit = {
        method,
        headers: headersFor(contentType),
        ...(body !== undefined ? { body } : {}),
        signal: controller.signal,
        redirect: 'manual',
      };
      // Node's fetch takes the pool as `dispatcher`; the DOM type does not know it.
      if (dispatcher) (init as unknown as { dispatcher?: Dispatcher }).dispatcher = dispatcher;
      const response = await doFetch(currentUrl, init);

      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get('location');
        await response.body?.cancel().catch(() => {});
        if (!location || hop >= MAX_REDIRECTS) {
          return failure('not_found', response.status);
        }
        currentUrl = new URL(location, currentUrl).toString();
        // 303 always, and 301/302 after a POST in practice, become a GET.
        if (response.status === 303 || (method === 'POST' && response.status !== 307 && response.status !== 308)) {
          method = 'GET';
          body = undefined;
          contentType = undefined;
        }
        continue;
      }

      const durationMs = Date.now() - started;

      // 304 means nothing changed: a success that carries no body and costs the
      // institution almost nothing. The best possible outcome for a poll.
      if (response.status === 304) {
        return {
          ok: true, status: 304, body: undefined,
          contentType: response.headers.get('content-type') ?? undefined,
          failureKind: undefined, retryAfterMs: undefined, durationMs,
          finalUrl: currentUrl,
          // Echoed back on a 304 by most servers; when absent, the ones we sent
          // are still valid, and the caller keeps what it had.
          etag: response.headers.get('etag') ?? undefined,
          lastModified: response.headers.get('last-modified') ?? undefined,
        };
      }

      const failureKind = classifyStatus(response.status) ?? undefined;
      const retryAfterMs = parseRetryAfter(response.headers.get('retry-after')) ?? undefined;

      if (failureKind) {
        await response.body?.cancel().catch(() => {});
        return failure(failureKind, response.status, {
          contentType: response.headers.get('content-type') ?? undefined,
          retryAfterMs,
        });
      }

      const read = await readCapped(response, maxBytes);
      if (read === null) {
        return failure('too_large', response.status, {
          contentType: response.headers.get('content-type') ?? undefined,
        });
      }

      return {
        ok: true, status: response.status, body: read,
        contentType: response.headers.get('content-type') ?? undefined,
        failureKind: undefined, retryAfterMs: undefined, durationMs: Date.now() - started,
        finalUrl: currentUrl,
        etag: response.headers.get('etag') ?? undefined,
        lastModified: response.headers.get('last-modified') ?? undefined,
      };
    }
  } catch (error) {
    // Refused before any request - by the check, or by the socket's own lookup
    // when the name changed its answer in between: our rule, not the
    // institution's answer.
    if (error instanceof BlockedAddressError || isBlockedAddressError(error)) return failure('blocked_address');
    // Did not resolve when checked: a connection failure, with nothing sent.
    if (error instanceof UnresolvableHostError) return failure('connection');
    const aborted = error instanceof Error && error.name === 'AbortError';
    return failure(aborted ? 'timeout' : 'connection');
  } finally {
    clearTimeout(timer);
  }
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * The body, or null if it is larger than we will hold.
 *
 * A declared length over the ceiling is refused without reading; an undeclared
 * one is read as a stream and abandoned the moment it crosses it.
 */
async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  if (!response.body) return new Uint8Array(await response.arrayBuffer());

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Registrable domain, used as the politeness bucket key. */
export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'invalid';
  }
}
