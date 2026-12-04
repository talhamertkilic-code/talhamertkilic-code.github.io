import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { fetchOnce, type CrawlerIdentity } from './http.js';

/**
 * The politeness layer against a real HTTP server, as the test rules require.
 *
 * Everything else in this package is exercised with a stubbed `fetchImpl`, which
 * tests our handling of a `Response` we constructed ourselves. What that cannot
 * see is everything between our code and the socket: whether the headers we
 * build actually arrive, whether the abort timer fires against a connection that
 * hangs rather than a promise that rejects, whether a redirect leaves `finalUrl`
 * pointing where we ended up, and whether a body survives as bytes when it is not
 * UTF-8 - which matters here, because Resmî Gazete serves windows-1254 and the
 * whole reason this function returns `Uint8Array` is that the caller decodes.
 *
 * A stub answers all of those the way we already believe. A server answers them
 * the way the network does.
 *
 * It listens on 127.0.0.1 with an ephemeral port. No test here touches a real
 * institution - that rule is not relaxed by this file, it is the reason for it.
 */

const identity: CrawlerIdentity = {
  contactEmail: 'info@example.test',
  infoUrl: 'https://example.test/bot',
};

let server: Server | null = null;

/** Starts a server for one test and hands back its base URL. */
async function serving(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<string> {
  server = createServer(handler);
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

afterEach(async () => {
  const running = server;
  server = null;
  if (running) {
    running.closeAllConnections?.();
    await new Promise<void>((resolve) => running.close(() => resolve()));
  }
});

describe('what actually goes out on the wire', () => {
  /**
   * Red line #4, measured rather than assumed. Resmî Gazete's WAF string-matches
   * "Bot" in the User-Agent and drops the request, so the identity travels in
   * From and X-Crawler-Info - and a header that our code builds but the runtime
   * declines to send would look identical in a mock.
   */
  it('sends the identity in headers and nothing bot-like in the User-Agent', async () => {
    let received: NodeJS.Dict<string | string[]> = {};
    const base = await serving((req, res) => {
      received = req.headers;
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html>ok</html>');
    });

    const outcome = await fetchOnce(`${base}/x`, { identity });

    expect(outcome.ok).toBe(true);
    expect(String(received['from'])).toContain('info@example.test');
    expect(String(received['x-crawler-info'])).toContain('https://example.test/bot');
    expect(String(received['user-agent'])).not.toMatch(/bot|crawler|spider/i);
    expect(String(received['accept-language'])).toContain('tr');
  });

  /**
   * The point of returning bytes. A mock hands back a JavaScript string that was
   * never encoded, so it can never show a charset being mangled in transit.
   */
  it('returns the body as bytes, so a non-UTF-8 page survives', async () => {
    // "Resmî Gazete" in windows-1254: the î is a single byte, 0xEE.
    const latin5 = Buffer.from([0x52, 0x65, 0x73, 0x6d, 0xee, 0x20, 0x47, 0x61, 0x7a]);
    const base = await serving((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=windows-1254' });
      res.end(latin5);
    });

    const outcome = await fetchOnce(`${base}/x`, { identity });

    expect(Buffer.from(outcome.body ?? new Uint8Array())).toEqual(latin5);
    expect(outcome.contentType).toContain('windows-1254');
  });

  /** The cheapest possible poll, and the one we most want to be sure works. */
  it('handles a real 304 as a success carrying no body', async () => {
    let sent: NodeJS.Dict<string | string[]> = {};
    const base = await serving((req, res) => {
      sent = req.headers;
      res.writeHead(304);
      res.end();
    });

    const outcome = await fetchOnce(`${base}/x`, {
      identity,
      ifNoneMatch: '"abc"',
      ifModifiedSince: 'Wed, 09 Sep 2026 06:00:00 GMT',
    });

    expect(outcome).toMatchObject({ ok: true, status: 304, body: undefined });
    expect(sent['if-none-match']).toBe('"abc"');
    expect(sent['if-modified-since']).toBe('Wed, 09 Sep 2026 06:00:00 GMT');
  });

  /**
   * Forgetting a single Retry-After means rediscovering the same limit all day,
   * so it is worth knowing the header survives a real response.
   */
  it('reads Retry-After in seconds from a real 429', async () => {
    const base = await serving((_req, res) => {
      res.writeHead(429, { 'retry-after': '120' });
      res.end();
    });

    const outcome = await fetchOnce(`${base}/x`, { identity });

    expect(outcome).toMatchObject({ ok: false, status: 429, failureKind: 'rate_limited' });
    expect(outcome.retryAfterMs).toBe(120_000);
  });

  it('reads Retry-After given as a date', async () => {
    const when = new Date(Date.now() + 90_000).toUTCString();
    const base = await serving((_req, res) => {
      res.writeHead(503, { 'retry-after': when });
      res.end();
    });

    const outcome = await fetchOnce(`${base}/x`, { identity });

    expect(outcome.failureKind).toBe('rate_limited');
    // Allow for the second the clock spent getting here.
    expect(outcome.retryAfterMs).toBeGreaterThan(80_000);
    expect(outcome.retryAfterMs).toBeLessThanOrEqual(90_000);
  });

  /** A block has to be told apart from a fault: one is about us, the other is not. */
  it('classifies a real 403 as forbidden', async () => {
    const base = await serving((_req, res) => {
      res.writeHead(403);
      res.end('nope');
    });

    expect(await fetchOnce(`${base}/x`, { identity })).toMatchObject({
      ok: false,
      status: 403,
      failureKind: 'forbidden',
    });
  });

  /**
   * The one a stub genuinely cannot test. A mock rejects immediately; here the
   * socket is open and silent, and the abort has to fire on its own.
   */
  it('gives up on a server that accepts the connection and says nothing', async () => {
    const base = await serving(() => {
      // Deliberately never responds.
    });

    const started = Date.now();
    const outcome = await fetchOnce(`${base}/x`, { identity, timeoutMs: 300 });

    expect(outcome.failureKind).toBe('timeout');
    expect(outcome.ok).toBe(false);
    expect(Date.now() - started).toBeLessThan(3000);
  });

  /**
   * `finalUrl` is what gets written to fetch_attempts, so a redirect that is not
   * followed through to the end makes the record of what we asked for wrong.
   */
  it('follows a redirect and reports where it ended up', async () => {
    const base = await serving((req, res) => {
      if (req.url === '/eski') {
        res.writeHead(302, { location: '/yeni' });
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html>yeni</html>');
    });

    const outcome = await fetchOnce(`${base}/eski`, { identity });

    expect(outcome.ok).toBe(true);
    expect(outcome.finalUrl).toBe(`${base}/yeni`);
    expect(Buffer.from(outcome.body ?? new Uint8Array()).toString()).toContain('yeni');
  });

  /**
   * Nothing listening is a connection failure and not a timeout. The distinction
   * is what tells a dead host apart from a slow one in fetch_attempts, and it is
   * the reason the --use-system-ca story was diagnosable at all: a TLS failure
   * lands here and would otherwise look like the institution being down.
   */
  it('reports nothing-listening as a connection failure', async () => {
    // Take a port and give it straight back, so it is almost certainly free.
    const base = await serving(() => {});
    const dead = base;
    const running = server;
    server = null;
    running?.closeAllConnections?.();
    await new Promise<void>((resolve) => running?.close(() => resolve()));

    const outcome = await fetchOnce(`${dead}/x`, { identity, timeoutMs: 2000 });

    expect(outcome.failureKind).toBe('connection');
    expect(outcome.status).toBeUndefined();
  });

  /**
   * HTTP 200 is not success. A WAF challenge and a maintenance page both answer
   * 200, and this layer's job is to hand the bytes on rather than to decide -
   * the lease is closed by the parse result, not by the status line.
   */
  it('reports a 200 that is really a challenge page as ok, and leaves the verdict to the parser', async () => {
    const base = await serving((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html><body>Checking your browser…</body></html>');
    });

    const outcome = await fetchOnce(`${base}/x`, { identity });

    expect(outcome.ok).toBe(true);
    expect(outcome.failureKind).toBeUndefined();
    expect(Buffer.from(outcome.body ?? new Uint8Array()).toString()).toContain('Checking');
  });
});
