import { describe, expect, it } from 'vitest';
import { RATE_LIMITS, clientAddress, createRateLimiter } from './rate-limit.js';

/** A clock the test drives, so nothing here waits on real time. */
function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => { t += ms; } };
}

const rule = { limit: 3, windowMs: 1000 };

describe('the window', () => {
  it('allows up to the limit and then refuses', () => {
    const c = clock();
    const limiter = createRateLimiter(c.now);

    expect(limiter.check('a', rule).allowed).toBe(true);
    expect(limiter.check('a', rule).allowed).toBe(true);
    expect(limiter.check('a', rule)).toMatchObject({ allowed: true, remaining: 0 });
    expect(limiter.check('a', rule).allowed).toBe(false);
  });

  /**
   * The reason for a sliding window rather than a fixed one: a fixed window lets
   * twice the limit through across its boundary, and the burst is the thing
   * being prevented.
   */
  it('does not let a burst through on a boundary', () => {
    const c = clock();
    const limiter = createRateLimiter(c.now);

    for (let i = 0; i < 3; i += 1) limiter.check('a', rule);
    // Almost a full window later: the earlier requests still count.
    c.advance(999);
    expect(limiter.check('a', rule).allowed).toBe(false);
  });

  it('frees a slot as each request leaves the window', () => {
    const c = clock();
    const limiter = createRateLimiter(c.now);

    limiter.check('a', rule);
    c.advance(400);
    limiter.check('a', rule);
    limiter.check('a', rule);
    expect(limiter.check('a', rule).allowed).toBe(false);

    // The first request is now outside the window; exactly one slot opens.
    c.advance(601);
    expect(limiter.check('a', rule).allowed).toBe(true);
    expect(limiter.check('a', rule).allowed).toBe(false);
  });

  it('tells the caller how long to wait, and never says zero when refusing', () => {
    const c = clock();
    const limiter = createRateLimiter(c.now);

    for (let i = 0; i < 3; i += 1) limiter.check('a', rule);
    const refused = limiter.check('a', rule);

    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });

  it('counts each key separately', () => {
    const c = clock();
    const limiter = createRateLimiter(c.now);

    for (let i = 0; i < 3; i += 1) limiter.check('a', rule);
    expect(limiter.check('a', rule).allowed).toBe(false);
    expect(limiter.check('b', rule).allowed).toBe(true);
  });
});

describe('memory', () => {
  /**
   * Without a sweep the map grows once per distinct key forever, which turns a
   * defence against flooding into a way of exhausting memory - the same attack,
   * arriving through the mitigation.
   */
  it('drops keys nobody has used for an hour', () => {
    const c = clock();
    const limiter = createRateLimiter(c.now);

    limiter.check('a', rule);
    limiter.check('b', rule);
    expect(limiter.size).toBe(2);

    c.advance(3_600_001);
    expect(limiter.sweep()).toBe(2);
    expect(limiter.size).toBe(0);
  });

  it('keeps keys that are still active', () => {
    const c = clock();
    const limiter = createRateLimiter(c.now);

    limiter.check('a', rule);
    c.advance(60_000);
    limiter.check('b', rule);

    expect(limiter.sweep()).toBe(0);
    expect(limiter.size).toBe(2);
  });

  it('does not let a refused key grow without bound', () => {
    const c = clock();
    const limiter = createRateLimiter(c.now);

    for (let i = 0; i < 200; i += 1) limiter.check('flooder', rule);
    // Refused requests are not recorded, so a flood cannot inflate the window it
    // is being measured against.
    c.advance(1001);
    expect(limiter.check('flooder', rule).allowed).toBe(true);
  });
});

describe('clientAddress', () => {
  /**
   * A header anyone can set is a rate-limit key anyone can rotate. Believing it
   * without a proxy in front is the same as having no limiter, while looking
   * like having one.
   */
  it('ignores X-Forwarded-For unless a proxy is trusted', () => {
    expect(clientAddress({ 'x-forwarded-for': '1.2.3.4' }, '10.0.0.1')).toBe('10.0.0.1');
  });

  /**
   * The right-most entry is the one our proxy appended; everything to its left
   * came from the client. Taking the left-most - the first version - let one
   * forged header per request walk past every limit.
   */
  it('takes the entry the trusted proxy appended, not the one the client sent', () => {
    expect(
      clientAddress({ 'x-forwarded-for': '6.6.6.6, 203.0.113.7' }, '10.0.0.1', { trustProxy: true }),
    ).toBe('203.0.113.7');
  });

  it('cannot be rotated by a client that forges the header', () => {
    const seen = new Set(
      ['1.1.1.1', '2.2.2.2', '3.3.3.3'].map((forged) =>
        clientAddress({ 'x-forwarded-for': `${forged}, 203.0.113.7` }, '10.0.0.1', { trustProxy: true }),
      ),
    );
    expect([...seen]).toEqual(['203.0.113.7']);
  });

  it('falls back to the socket when the header is absent or empty', () => {
    expect(clientAddress({}, '10.0.0.1', { trustProxy: true })).toBe('10.0.0.1');
    expect(clientAddress({ 'x-forwarded-for': '' }, '10.0.0.1', { trustProxy: true })).toBe('10.0.0.1');
  });

  it('never returns undefined, so a missing address cannot become a shared bucket key of its own', () => {
    expect(clientAddress({}, undefined)).toBe('unknown');
  });
});

describe('the configured limits', () => {
  it('are all bounded and positive', () => {
    for (const [name, limit] of Object.entries(RATE_LIMITS)) {
      expect(limit.limit, name).toBeGreaterThan(0);
      expect(limit.windowMs, name).toBeGreaterThan(0);
    }
  });

  /**
   * The export is the most expensive query and the most sensitive response, so
   * it is deliberately tighter than ordinary authenticated traffic.
   */
  it('hold the export below general traffic', () => {
    expect(RATE_LIMITS.dsrExport.limit).toBeLessThan(RATE_LIMITS.authenticated.limit);
  });
});
