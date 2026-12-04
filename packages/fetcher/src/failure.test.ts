import { describe, expect, it } from 'vitest';
import {
  CIRCUIT_FAILURE_LIMIT,
  classifyStatus,
  decideReaction,
  MAX_ATTEMPTS_PER_PLAN,
  parseRetryAfter,
  type FailureContext,
} from './failure.js';

const fixedBackoff = (attempt: number) => attempt * 1000;

function ctx(over: Partial<FailureContext> = {}): FailureContext {
  return { kind: 'timeout', consecutiveFailures: 0, attemptOnPlan: 1, ...over };
}

describe('classifyStatus', () => {
  it('treats 2xx as usable', () => {
    expect(classifyStatus(200)).toBeNull();
    expect(classifyStatus(204)).toBeNull();
  });

  it('reads 429 and 503 as "slow down", not as a broken route', () => {
    // 503 is frequently a WAF throttle rather than a real outage, and switching
    // routes in response looks like evasion.
    expect(classifyStatus(429)).toBe('rate_limited');
    expect(classifyStatus(503)).toBe('rate_limited');
  });

  it('reads 401/403 as blocked', () => {
    expect(classifyStatus(401)).toBe('forbidden');
    expect(classifyStatus(403)).toBe('forbidden');
  });

  it('reads 404/410 as a changed structure', () => {
    expect(classifyStatus(404)).toBe('not_found');
    expect(classifyStatus(410)).toBe('not_found');
  });

  it('reads 5xx as a server-side error', () => {
    expect(classifyStatus(500)).toBe('server_error');
    expect(classifyStatus(502)).toBe('server_error');
  });
});

describe('decideReaction', () => {
  it('backs off on the same route when rate limited, honouring Retry-After', () => {
    // Switching URLs on a host that just asked us to wait is what gets a crawler
    // banned, so this must never move down the chain.
    expect(decideReaction(ctx({ kind: 'rate_limited', retryAfterMs: 30_000 }), fixedBackoff))
      .toEqual({ action: 'retry_same', delayMs: 30_000 });
  });

  it('falls back to its own backoff when the server sent no Retry-After', () => {
    expect(decideReaction(ctx({ kind: 'rate_limited', attemptOnPlan: 2 }), fixedBackoff))
      .toEqual({ action: 'retry_same', delayMs: 2000 });
  });

  it('retries transient failures, then moves to the next plan', () => {
    expect(decideReaction(ctx({ kind: 'timeout', attemptOnPlan: 1 }), fixedBackoff).action)
      .toBe('retry_same');
    expect(decideReaction(ctx({ kind: 'timeout', attemptOnPlan: MAX_ATTEMPTS_PER_PLAN }), fixedBackoff))
      .toEqual({ action: 'next_plan', alert: false });
  });

  it('switches route and alerts when we are refused', () => {
    // This is exactly what resmigazete.gov.tr's WAF did to a bot-named UA.
    expect(decideReaction(ctx({ kind: 'forbidden' }), fixedBackoff))
      .toEqual({ action: 'next_plan', alert: true });
  });

  it('treats an empty parse as a loud failure, not a success', () => {
    // HTTP said 200. A naive crawler would record success and produce nothing,
    // and nobody would notice until a client complained.
    expect(decideReaction(ctx({ kind: 'empty_parse' }), fixedBackoff))
      .toEqual({ action: 'next_plan', alert: true });
  });

  it('never tries to route around robots.txt', () => {
    expect(decideReaction(ctx({ kind: 'robots_excluded' }), fixedBackoff))
      .toEqual({ action: 'escalate', alert: true });
  });

  it('opens the circuit once a host has refused us repeatedly', () => {
    expect(
      decideReaction(ctx({ kind: 'timeout', consecutiveFailures: CIRCUIT_FAILURE_LIMIT - 1 }), fixedBackoff),
    ).toEqual({ action: 'open_circuit', alert: true });
  });

  it('lets the circuit breaker outrank a rate limit', () => {
    // Continuing to probe a host that has failed five times running is how
    // goodwill is lost, whatever the individual status code says.
    expect(
      decideReaction(
        ctx({ kind: 'rate_limited', retryAfterMs: 1000, consecutiveFailures: CIRCUIT_FAILURE_LIMIT }),
        fixedBackoff,
      ).action,
    ).toBe('open_circuit');
  });
});

describe('parseRetryAfter', () => {
  const now = new Date('2026-09-08T10:00:00Z');

  it('reads delta-seconds', () => {
    expect(parseRetryAfter('120', now)).toBe(120_000);
  });

  it('reads an HTTP date', () => {
    expect(parseRetryAfter('Tue, 08 Sep 2026 10:02:00 GMT', now)).toBe(120_000);
  });

  it('clamps a date already in the past to zero rather than going negative', () => {
    expect(parseRetryAfter('Tue, 08 Sep 2026 09:58:00 GMT', now)).toBe(0);
  });

  it('returns null for absent or malformed values so the caller uses its own backoff', () => {
    // A malformed header must not be read as "retry immediately".
    expect(parseRetryAfter(null, now)).toBeNull();
    expect(parseRetryAfter('', now)).toBeNull();
    expect(parseRetryAfter('yakinda', now)).toBeNull();
  });
});
