import { describe, expect, it } from 'vitest';
import { decideAlert, runwayMinutes, type AlertContext } from './alerting.js';

// Resmî Gazete's seeded morning window, in Istanbul local time.
const morning = [{ daysOfWeek: [], startHour: 6, endHour: 11 }];

function ctx(over: Partial<AlertContext> = {}): AlertContext {
  return {
    sourceKey: 'resmi-gazete',
    sourceNameTr: 'Resmî Gazete',
    isCritical: true,
    kind: 'timeout',
    rescuedByFallback: false,
    chainExhausted: false,
    consecutiveFailures: 0,
    windows: morning,
    // 06:00 UTC = 09:00 Istanbul: inside the window.
    now: new Date('2026-09-08T06:00:00Z'),
    ...over,
  };
}

describe('runwayMinutes', () => {
  it('reports zero while the publication window is open', () => {
    // The firm could be looking right now; there is no repair budget left.
    expect(runwayMinutes(new Date('2026-09-08T06:00:00Z'), morning)).toBe(0);
  });

  it('reports the minutes until the window opens', () => {
    // 02:00 UTC = 05:00 Istanbul, one hour before the 06:00 window.
    const runway = runwayMinutes(new Date('2026-09-08T02:00:00Z'), morning);
    expect(runway).toBeGreaterThan(0);
    expect(runway).toBeLessThanOrEqual(60);
  });

  it('returns null when a source has no declared window', () => {
    expect(runwayMinutes(new Date(), [])).toBeNull();
  });
});

describe('decideAlert', () => {
  it('stays quiet on a single timeout', () => {
    // Restraint is what keeps p1 meaningful. An operator who mutes the channel is
    // worse off than one with no alerts at all.
    expect(decideAlert(ctx({ kind: 'timeout', consecutiveFailures: 0 }))).toBeNull();
  });

  it('speaks up once transient failures stop looking transient', () => {
    const alert = decideAlert(ctx({ kind: 'timeout', consecutiveFailures: 3 }));
    expect(alert?.severity).toBe('p1'); // critical source, window already open
  });

  it('alerts immediately on a block, without waiting for retries', () => {
    // 403 never heals by itself: it means the WAF changed its mind about us.
    const alert = decideAlert(ctx({ kind: 'forbidden' }));
    expect(alert).not.toBeNull();
    expect(alert?.severity).toBe('p1');
    expect(alert?.messageTr).toContain('WAF');
  });

  it('alerts on an empty parse even though HTTP succeeded', () => {
    const alert = decideAlert(ctx({ kind: 'empty_parse' }));
    expect(alert?.messageTr).toContain('parser');
  });

  it('still reports a broken primary route when a fallback rescued the run', () => {
    // No data was lost today, but plan A is gone. Left alone, the chain erodes
    // until there is nothing left to fall back to.
    const alert = decideAlert(ctx({ kind: 'forbidden', rescuedByFallback: true }));
    expect(alert?.severity).toBe('p2');
  });

  it('downgrades to a digest when a fallback covered a transient failure', () => {
    const alert = decideAlert(ctx({ kind: 'timeout', rescuedByFallback: true }));
    expect(alert?.severity).toBe('p3');
  });

  it('raises p1 when the whole chain is exhausted on a critical source', () => {
    const alert = decideAlert(ctx({ chainExhausted: true }));
    expect(alert?.severity).toBe('p1');
    expect(alert?.dedupeKey).toBe('resmi-gazete:exhausted');
  });

  it('keeps a non-critical source outside its window at p2', () => {
    const alert = decideAlert(
      ctx({
        sourceKey: 'turkpatent',
        sourceNameTr: 'Türk Patent',
        isCritical: false,
        chainExhausted: true,
        now: new Date('2026-09-08T20:00:00Z'), // 23:00 Istanbul, window closed
      }),
    );
    expect(alert?.severity).toBe('p2');
  });

  it('tells the operator how much time is left', () => {
    // "Fix it before the client notices" only works if you know how long you have.
    const open = decideAlert(ctx({ kind: 'forbidden' }));
    expect(open?.messageTr).toContain('ŞU AN');
    expect(open?.runwayMinutes).toBe(0);

    const ahead = decideAlert(ctx({ kind: 'forbidden', now: new Date('2026-09-08T02:00:00Z') }));
    expect(ahead?.messageTr).toMatch(/~\d+ dakika/);
    expect(ahead?.runwayMinutes).toBeGreaterThan(0);
  });

  it('collapses repeats of the same problem onto one dedupe key', () => {
    // Fifty notifications for one broken parser is how alerting dies.
    const a = decideAlert(ctx({ kind: 'forbidden', consecutiveFailures: 1 }));
    const b = decideAlert(ctx({ kind: 'forbidden', consecutiveFailures: 2 }));
    expect(a?.dedupeKey).toBe(b?.dedupeKey);
  });
});
