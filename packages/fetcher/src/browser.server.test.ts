import { existsSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createBrowserPool, type BrowserPool } from './browser.js';
import { assertPublicUrl } from './address-guard.js';
import type { CrawlerIdentity } from './http.js';

/**
 * The browser channel against a real HTTP server on 127.0.0.1.
 *
 * Same reasoning as `http.server.test.ts`, with one more thing worth proving: the
 * politeness ledger depends on this module blocking subresources and reporting
 * how many requests actually left. A stubbed browser would tell us what we
 * already believe about both. A real Chromium against a real socket tells us
 * what happens.
 *
 * Skipped, not failed, where Chromium is not installed. The rest of the suite
 * must run on a machine that has never downloaded a browser, and a missing
 * binary is an environment fact rather than a defect in this code.
 *
 * No test here touches a real institution.
 */

const identity: CrawlerIdentity = {
  contactEmail: 'info@example.test',
  infoUrl: 'https://example.test/bot',
};

async function chromiumAvailable(): Promise<boolean> {
  try {
    const { chromium } = await import('playwright');
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
}

const available = await chromiumAvailable();

describe.skipIf(!available)('browser channel against a local server', () => {
  let server: Server;
  let base: string;
  let pool: BrowserPool;
  const seen: { path: string; headers: IncomingMessage['headers'] }[] = [];

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      seen.push({ path: req.url ?? '', headers: req.headers });

      if (req.url === '/list') {
        // A list that only exists after a script runs - the exact shape that
        // put these sources on the browser channel.
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html><head>
          <link rel="stylesheet" href="/style.css">
          <script src="/app.js"></script>
        </head><body>
          <nav>Menü</nav>
          <img src="/logo.png"><img src="/banner.jpg">
          <div id="root"></div>
        </body></html>`);
        return;
      }
      if (req.url === '/app.js') {
        res.writeHead(200, { 'content-type': 'application/javascript' });
        res.end(`document.addEventListener('DOMContentLoaded', () => {
          setTimeout(() => {
            document.getElementById('root').innerHTML =
              '<div class="block-collection-box"><a class="collection-title" href="/d/1">Duyuru bir</a></div>';
          }, 150);
        });`);
        return;
      }
      // A page whose script reaches for the cloud metadata service - what a
      // defaced government page would do with a browser on our machine.
      if (req.url === '/sizinti') {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end(`<html><body><div id="liste">Duyurular</div>
          <script>fetch('http://169.254.169.254/latest/meta-data/').catch(() => {});</script>
        </body></html>`);
        return;
      }
      if (req.url === '/forbidden') {
        res.writeHead(429, { 'retry-after': '120' });
        res.end('slow down');
        return;
      }
      // Images and stylesheets: served if asked, so a request that gets here
      // proves the blocking failed.
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end('x');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    // The test server stands in for a public host; everything else is judged
    // by the production rule.
    pool = createBrowserPool({
      addressGuard: (u) => (u.startsWith(base) ? Promise.resolve() : assertPublicUrl(u)),
    });
  }, 60_000);

  afterAll(async () => {
    await pool.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('returns the list that only exists after scripts run', async () => {
    const out = await pool.render(`${base}/list`, {
      identity,
      waitForSelector: '.block-collection-box',
    });
    expect(out.ok).toBe(true);
    expect(out.html).toContain('Duyuru bir');
  }, 60_000);

  it('never downloads images or stylesheets', async () => {
    seen.length = 0;
    await pool.render(`${base}/list`, { identity, waitForSelector: '.block-collection-box' });
    const paths = seen.map((s) => s.path);
    // If these arrived, one lease would be quietly paying for many more
    // requests than it recorded - on exactly the hosts that matter most.
    expect(paths).not.toContain('/logo.png');
    expect(paths).not.toContain('/banner.jpg');
    expect(paths).not.toContain('/style.css');
    expect(paths).toContain('/list');
    expect(paths).toContain('/app.js');
  }, 60_000);

  it('reports the requests that actually left, for the ledger', async () => {
    seen.length = 0;
    const out = await pool.render(`${base}/list`, {
      identity,
      waitForSelector: '.block-collection-box',
    });
    // The document and its script. Not the two images and the stylesheet.
    expect(out.requestCount).toBe(seen.length);
    expect(out.requestCount).toBe(2);
  }, 60_000);

  it('sends the same identity our plain fetches send', async () => {
    seen.length = 0;
    await pool.render(`${base}/list`, { identity, waitForSelector: '.block-collection-box' });
    const doc = seen.find((s) => s.path === '/list')!;
    // A browser announcing itself differently would be a second identity to the
    // same institution, which is the opposite of the point (red line #4).
    expect(doc.headers.from).toBe('info@example.test');
    expect(doc.headers['x-crawler-info']).toBe('https://example.test/bot');
    expect(doc.headers['user-agent']).not.toMatch(/bot/i);
    expect(doc.headers['user-agent']).not.toMatch(/HeadlessChrome/);
  }, 60_000);

  it('classifies a rate limit rather than returning its body', async () => {
    const out = await pool.render(`${base}/forbidden`, { identity });
    expect(out.ok).toBe(false);
    expect(out.failureKind).toBe('rate_limited');
    expect(out.html).toBeUndefined();
  }, 60_000);

  it('still returns the page when the list never arrives, so the caller decides', async () => {
    // A render that finished before the list did must reach the parse gate,
    // which knows what a maintenance page looks like on that institution's site.
    // This module deliberately does not.
    const out = await pool.render(`${base}/list`, {
      identity,
      waitForSelector: '.never-appears',
      timeoutMs: 1_500,
    });
    expect(out.ok).toBe(true);
    expect(out.html).toContain('<nav>');
  }, 60_000);

  /** Found in the 2026-09-13 security audit. */
  it('refuses a page script that reaches for a private address', async () => {
    const out = await pool.render(`${base}/sizinti`, { identity, settleMs: 500 });
    expect(out.ok).toBe(true);
    expect(out.blockedRequests).toBeGreaterThanOrEqual(1);
  });
});
