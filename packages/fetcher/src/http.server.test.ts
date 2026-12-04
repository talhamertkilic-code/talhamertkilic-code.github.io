import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { fetchOnce as fetchGuarded, type CrawlerIdentity, type PoliteFetchOptions } from './http.js';
import { assertPublicUrl, createPublicOnlyDispatcher, publicOnlyLookup } from './address-guard.js';
import type { LookupFunction } from 'node:net';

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

/**
 * The test server listens on 127.0.0.1, which the address guard refuses - by
 * design. These tests are about what crosses the wire, so they turn it off;
 * the guard's own tests below leave it on.
 */
function fetchOnce(url: string, options: PoliteFetchOptions) {
  return fetchGuarded(url, { addressGuard: false, ...options });
}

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

describe('where a request may not go', () => {
  /** Found in the 2026-09-13 security audit: nothing checked where a link pointed. */
  it('refuses the local machine by default, and the server never hears of it', async () => {
    let hits = 0;
    const base = await serving((_req, res) => {
      hits += 1;
      res.end('iç');
    });

    const outcome = await fetchGuarded(`${base}/`, { identity });

    expect(outcome.ok).toBe(false);
    expect(outcome.failureKind).toBe('blocked_address');
    expect(hits).toBe(0);
  });

  /**
   * The usual form of the attack: a public address that redirects inward. The
   * test server stands in for the public host; the guard lets it through and
   * judges the redirect target as it would in production.
   */
  it('checks every redirect hop, not just the first', async () => {
    const base = await serving((_req, res) => {
      res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
      res.end();
    });

    const outcome = await fetchGuarded(`${base}/kurum`, {
      identity,
      addressGuard: (u) => (u.startsWith(base) ? Promise.resolve() : assertPublicUrl(u)),
    });

    expect(outcome.failureKind).toBe('blocked_address');
    expect(outcome.finalUrl).toBe('http://169.254.169.254/latest/meta-data/');
  });

  it('gives up on a chain of redirects that does not end', async () => {
    const base = await serving((req, res) => {
      const n = Number(req.url?.slice(1) ?? '0');
      res.writeHead(302, { location: `/${n + 1}` });
      res.end();
    });

    const outcome = await fetchOnce(`${base}/0`, { identity });

    expect(outcome.ok).toBe(false);
    expect(outcome.status).toBe(302);
  });

  it('turns a POST into a GET on a 303, as a browser would', async () => {
    const seen: string[] = [];
    const base = await serving((req, res) => {
      seen.push(`${req.method} ${req.url}`);
      if (req.url === '/ara') {
        res.writeHead(303, { location: '/sonuc' });
        res.end();
        return;
      }
      res.end('sonuç');
    });

    const outcome = await fetchOnce(`${base}/ara`, {
      identity, method: 'POST', body: '{"q":1}', contentType: 'application/json',
    });

    expect(outcome.ok).toBe(true);
    expect(seen).toEqual(['POST /ara', 'GET /sonuc']);
  });
});

describe('how much we will read', () => {
  it('refuses an answer that declares itself too large, without reading it', async () => {
    const base = await serving((_req, res) => {
      res.writeHead(200, { 'content-length': String(5000) });
      res.end('x'.repeat(5000));
    });

    const outcome = await fetchOnce(`${base}/`, { identity, maxBytes: 1024 });

    expect(outcome.ok).toBe(false);
    expect(outcome.failureKind).toBe('too_large');
  });

  it('stops reading an undeclared stream at the ceiling', async () => {
    const base = await serving((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      // Chunked, no length: only reading tells us how big it is.
      for (let i = 0; i < 10; i += 1) res.write('y'.repeat(512));
      res.end();
    });

    const outcome = await fetchOnce(`${base}/`, { identity, maxBytes: 2048 });

    expect(outcome.failureKind).toBe('too_large');
  });

  it('reads an ordinary answer whole', async () => {
    const base = await serving((_req, res) => {
      res.end('z'.repeat(1500));
    });

    const outcome = await fetchOnce(`${base}/`, { identity, maxBytes: 2048 });

    expect(outcome.ok).toBe(true);
    expect(outcome.body?.byteLength).toBe(1500);
  });
});

describe('a name that changes its answer between check and connection', () => {
  /** Every name resolves to the local test server; no real DNS is consulted. */
  const toLocalServer: LookupFunction = (_hostname, options, callback) => {
    if (options.all) callback(null, [{ address: '127.0.0.1', family: 4 }]);
    else callback(null, '127.0.0.1', 4);
  };

  /**
   * The plumbing, proved on its own: a pool from the undici package, handed to
   * Node's built-in fetch, really does resolve names through our lookup. Without
   * this the rebinding test below could pass for the wrong reason.
   */
  it('routes the socket through our lookup', async () => {
    const base = await serving((_req, res) => {
      res.end('ulaştı');
    });
    const port = new URL(base).port;
    const permissive = createPublicOnlyDispatcher(publicOnlyLookup(toLocalServer, () => false));
    try {
      const outcome = await fetchGuarded(`http://kurum.test:${port}/`, {
        identity, addressGuard: async () => {}, dispatcher: permissive,
      });
      expect(outcome.ok).toBe(true);
      expect(Buffer.from(outcome.body ?? new Uint8Array()).toString()).toBe('ulaştı');
    } finally {
      await permissive.close();
    }
  });

  /**
   * DNS rebinding: the check was told "public", the connection is told
   * "127.0.0.1". Found in the audit's own first fix, which only checked before
   * connecting - so a rebinding domain linked from a defaced page walked past it.
   */
  it('refuses at connect time, and the server never hears of it', async () => {
    let hits = 0;
    const base = await serving((_req, res) => {
      hits += 1;
      res.end('iç');
    });
    const port = new URL(base).port;
    const guarded = createPublicOnlyDispatcher(publicOnlyLookup(toLocalServer));
    try {
      const outcome = await fetchGuarded(`http://rebind.test:${port}/`, {
        identity,
        // The pre-connection check was answered with a public address.
        addressGuard: async () => {},
        dispatcher: guarded,
      });
      expect(outcome.ok).toBe(false);
      expect(outcome.failureKind).toBe('blocked_address');
      expect(hits).toBe(0);
    } finally {
      await guarded.close();
    }
  });
});
