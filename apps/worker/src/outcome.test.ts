import { describe, expect, it } from 'vitest';
import { MAX_DELIVERIES, deadLetterSeverity, decideOutcome, retryDelayMs } from './outcome.js';

describe('decideOutcome', () => {
  it('archives a message that was handled', () => {
    expect(decideOutcome({ ok: true }, 1)).toEqual({ action: 'archive' });
  });

  it('retries a transient failure', () => {
    expect(decideOutcome({ ok: false, error: 'timeout' }, 1)).toMatchObject({ action: 'retry' });
  });

  it('stops retrying a message that cannot succeed', () => {
    // A document that will not parse will not parse better in ten minutes, and
    // each attempt costs another request to an institution that already gave us
    // everything it had.
    expect(decideOutcome({ ok: false, permanent: true, error: 'malformed document' }, 1))
      .toEqual({ action: 'dead_letter', reason: 'malformed document' });
  });

  it('dead-letters a message that keeps failing', () => {
    // Without this, one bad document is retried forever: burning model credit,
    // filling the alert channel, and hiding the healthy backlog behind it.
    const outcome = decideOutcome({ ok: false, error: 'connection reset' }, MAX_DELIVERIES);
    expect(outcome.action).toBe('dead_letter');
    if (outcome.action === 'dead_letter') {
      expect(outcome.reason).toContain('connection reset');
    }
  });

  it('still retries on the delivery just before the limit', () => {
    expect(decideOutcome({ ok: false }, MAX_DELIVERIES - 1).action).toBe('retry');
  });
});

describe('retryDelayMs', () => {
  it('starts slower than a typical job queue', () => {
    // Most failures here are a government site being slow. A tight retry loop is
    // exactly the behaviour the politeness contract exists to prevent, and the
    // queue must not become a way around it.
    expect(retryDelayMs(1)).toBeGreaterThanOrEqual(30_000);
  });

  it('backs off further with each redelivery', () => {
    expect(retryDelayMs(2)).toBeGreaterThan(retryDelayMs(1));
    expect(retryDelayMs(3)).toBeGreaterThan(retryDelayMs(2));
  });

  it('caps rather than growing without bound', () => {
    expect(retryDelayMs(99)).toBe(retryDelayMs(4));
  });
});

describe('deadLetterSeverity', () => {
  it('wakes someone when an approved client email cannot be sent', () => {
    // The lawyer already approved it and believes it went out.
    expect(deadLetterSeverity('deliver')).toBe('p1');
  });

  it('is quieter for a failure the next pass will pick up', () => {
    expect(deadLetterSeverity('classify')).toBe('p3');
    expect(deadLetterSeverity('summarise')).toBe('p3');
  });

  it('treats a broken crawl as worth looking at today', () => {
    expect(deadLetterSeverity('crawl')).toBe('p2');
  });
});
