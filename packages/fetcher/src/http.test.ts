import { describe, expect, it, vi } from 'vitest';
import { buildHeaders, domainOf, fetchOnce } from './http.js';

const identity = { contactEmail: 'bot@mevzudar.com', infoUrl: 'https://mevzudar.com/bot' };

function response(init: {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  url?: string;
}): Response {
  return {
    status: init.status ?? 200,
    url: init.url ?? 'https://example.gov.tr/x',
    headers: new Headers(init.headers ?? {}),
    arrayBuffer: async () => new TextEncoder().encode(init.body ?? '').buffer,
  } as unknown as Response;
}

describe('buildHeaders', () => {
  it('carries the identity in headers, never in the User-Agent', () => {
    // Measured 2026-09-07: a bot name in the UA makes resmigazete.gov.tr's WAF
    // drop the request, while the same request with these headers returns 200.
    const headers = buildHeaders(identity);
    expect(headers.From).toBe('bot@mevzudar.com');
    expect(headers['X-Crawler-Info']).toBe('https://mevzudar.com/bot');
    expect(headers['User-Agent']).not.toMatch(/bot|crawler|spider/i);
  });

  it('sends a real Chrome User-Agent, because that is what we run', () => {
    expect(buildHeaders(identity)['User-Agent']).toContain('Chrome/');
  });

  it('asks for Turkish content', () => {
    expect(buildHeaders(identity)['Accept-Language']).toContain('tr');
  });

  it('carries an institution’s own API headers', () => {
    // TÜİK's portal answers its press API only when the request carries the
    // portal's own X-Requested-With. That is the API's contract.
    const headers = buildHeaders(identity, { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' });
    expect(headers['X-Requested-With']).toBe('XMLHttpRequest');
    expect(headers.Accept).toBe('application/json');
  });

  it('never lets a caller replace who we say we are', () => {
    // Red line #4 in code form. A caller - or a future adapter written in a
    // hurry - must not be able to send a request that hides our identity.
    const headers = buildHeaders(identity, {
      'User-Agent': 'SomethingElse/1.0',
      From: 'nobody@example.test',
      'X-Crawler-Info': 'https://example.test',
    });
    expect(headers['User-Agent']).toContain('Chrome/');
    expect(headers.From).toBe('bot@mevzudar.com');
    expect(headers['X-Crawler-Info']).toBe('https://mevzudar.com/bot');
  });

  it('drops identity headers in any letter case instead of sending both', () => {
    // Header names are case-insensitive. A lowercase `user-agent` beside ours
    // would be sent as well, and joined into one value that is neither.
    const headers = buildHeaders(identity, { 'user-agent': 'x', from: 'y', 'x-crawler-info': 'z' });
    const names = Object.keys(headers).map((n) => n.toLowerCase());
    expect(names.filter((n) => n === 'user-agent')).toHaveLength(1);
    expect(names.filter((n) => n === 'from')).toHaveLength(1);
    expect(names.filter((n) => n === 'x-crawler-info')).toHaveLength(1);
    expect(headers.From).toBe('bot@mevzudar.com');
  });
});

describe('fetchOnce', () => {
  it('returns the body on success', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response({ body: 'merhaba' }));
    const outcome = await fetchOnce('https://example.gov.tr/x', { identity, fetchImpl: fetchImpl as never });

    expect(outcome.ok).toBe(true);
    expect(new TextDecoder().decode(outcome.body)).toBe('merhaba');
  });

  it('treats 304 as a success with no body', async () => {
    // The best outcome a poll can have: nothing changed, and the institution
    // spent almost nothing answering us.
    const fetchImpl = vi.fn().mockResolvedValue(response({ status: 304 }));
    const outcome = await fetchOnce('https://example.gov.tr/x', { identity, fetchImpl: fetchImpl as never });

    expect(outcome.ok).toBe(true);
    expect(outcome.status).toBe(304);
    expect(outcome.body).toBeUndefined();
  });

  it('reads Retry-After when the host asks us to slow down', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(response({ status: 429, headers: { 'retry-after': '90' } }));
    const outcome = await fetchOnce('https://example.gov.tr/x', { identity, fetchImpl: fetchImpl as never });

    expect(outcome.ok).toBe(false);
    expect(outcome.failureKind).toBe('rate_limited');
    expect(outcome.retryAfterMs).toBe(90_000);
  });

  it('classifies a block as forbidden rather than as a generic error', async () => {
    // 403 means the WAF changed its mind about us; that needs a different
    // reaction from a timeout, and an alert.
    const fetchImpl = vi.fn().mockResolvedValue(response({ status: 403 }));
    const outcome = await fetchOnce('https://example.gov.tr/x', { identity, fetchImpl: fetchImpl as never });
    expect(outcome.failureKind).toBe('forbidden');
  });

  it('reports a timeout as a timeout', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const fetchImpl = vi.fn().mockRejectedValue(abort);
    const outcome = await fetchOnce('https://example.gov.tr/x', { identity, fetchImpl: fetchImpl as never });

    expect(outcome.ok).toBe(false);
    expect(outcome.failureKind).toBe('timeout');
  });

  it('reports a connection failure separately from a timeout', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    const outcome = await fetchOnce('https://example.gov.tr/x', { identity, fetchImpl: fetchImpl as never });
    expect(outcome.failureKind).toBe('connection');
  });

  it('sends conditional headers when the source supports them', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response({ status: 304 }));
    await fetchOnce('https://example.gov.tr/x', {
      identity,
      ifNoneMatch: '"abc"',
      fetchImpl: fetchImpl as never,
    });

    const sent = fetchImpl.mock.calls[0]?.[1] as { headers: Record<string, string> };
    expect(sent.headers['If-None-Match']).toBe('"abc"');
  });

  it('omits conditional headers when there is nothing to compare against', async () => {
    // resmigazete.gov.tr sends no ETag at all, so these must not be sent empty.
    const fetchImpl = vi.fn().mockResolvedValue(response({}));
    await fetchOnce('https://example.gov.tr/x', { identity, fetchImpl: fetchImpl as never });

    const sent = fetchImpl.mock.calls[0]?.[1] as { headers: Record<string, string> };
    expect(sent.headers).not.toHaveProperty('If-None-Match');
  });

  it('follows a redirect itself and records where it landed', async () => {
    // One hop at a time, so every hop can pass the address check: fetch is
    // asked not to follow, and the second request goes to the Location.
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response({ status: 302, headers: { location: '/final' } }))
      .mockResolvedValueOnce(response({ body: 'x' }));
    const outcome = await fetchOnce('https://example.gov.tr/start', { identity, fetchImpl: fetchImpl as never });
    expect(outcome.finalUrl).toBe('https://example.gov.tr/final');
    expect(fetchImpl.mock.calls[1]?.[0]).toBe('https://example.gov.tr/final');
    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({ redirect: 'manual' });
  });
});

describe('domainOf', () => {
  it('strips www so one host is one politeness bucket', () => {
    // Otherwise www.resmigazete.gov.tr and resmigazete.gov.tr would each get
    // their own rate limit, doubling what we send the institution.
    expect(domainOf('https://www.resmigazete.gov.tr/fihrist')).toBe('resmigazete.gov.tr');
    expect(domainOf('https://resmigazete.gov.tr/x')).toBe('resmigazete.gov.tr');
  });

  it('does not throw on a malformed URL', () => {
    expect(domainOf('not a url')).toBe('invalid');
  });
});
