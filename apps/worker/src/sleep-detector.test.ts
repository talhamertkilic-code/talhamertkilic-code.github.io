import { describe, expect, it } from 'vitest';
import { createSleepDetector } from './sleep-detector.js';

const MINUTE = 60_000;

function clock(start = Date.parse('2026-09-21T02:00:00Z')) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe('a worker that knows it slept', () => {
  it('stays quiet while its minute timer fires on time', () => {
    const c = clock();
    const detector = createSleepDetector({ intervalMs: MINUTE, now: c.now });
    for (let i = 0; i < 60; i += 1) {
      c.advance(MINUTE + 800);
      detector.tick();
    }
    expect(detector.report()).toEqual({ gaps24h: [], totalGaps: 0 });
  });

  it('counts the night of 2026-09-21: three freezes, the longest first', () => {
    const c = clock();
    const detector = createSleepDetector({ intervalMs: MINUTE, now: c.now });
    for (const hours of [4, 5, 4.5]) {
      c.advance(hours * 60 * MINUTE);
      detector.tick();
      c.advance(MINUTE);
      detector.tick();
    }
    const report = detector.report();
    expect(report.totalGaps).toBe(3);
    expect(report.gaps24h.map((g) => g.minutes)).toEqual([299, 269, 239]);
  });

  it('forgets freezes older than a day, but keeps counting them', () => {
    const c = clock();
    const detector = createSleepDetector({ intervalMs: MINUTE, now: c.now });
    c.advance(3 * 60 * MINUTE);
    detector.tick();
    c.advance(25 * 60 * MINUTE);
    detector.tick();
    const report = detector.report();
    expect(report.totalGaps).toBe(2);
    // Only the second one is still inside the last 24 hours.
    expect(report.gaps24h).toHaveLength(1);
  });
});
