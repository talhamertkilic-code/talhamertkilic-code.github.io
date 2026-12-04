import { describe, expect, it } from 'vitest';
import { backoffMs, isWithinWindow, istanbulParts } from './time.js';

describe('istanbulParts', () => {
  it('reads wall-clock time in Istanbul, not UTC', () => {
    // 2026-09-07T21:30:00Z is 2026-09-08 00:30 in Istanbul (UTC+3): next day.
    const { dayOfWeek, hour } = istanbulParts(new Date('2026-09-07T21:30:00Z'));
    expect(hour).toBe(0);
    expect(dayOfWeek).toBe(2); // Tuesday
  });
});

describe('isWithinWindow', () => {
  const morning = [{ daysOfWeek: [], startHour: 6, endHour: 10 }];

  it('polls inside the window', () => {
    // 06:00 UTC = 09:00 Istanbul.
    expect(isWithinWindow(new Date('2026-09-07T06:00:00Z'), morning)).toBe(true);
  });

  it('stays silent outside the window', () => {
    // 20:00 UTC = 23:00 Istanbul.
    expect(isWithinWindow(new Date('2026-09-07T20:00:00Z'), morning)).toBe(false);
  });

  it('honours day-of-week restrictions', () => {
    // SPK publishes its bulletin weekly; Monday must not trigger a Thursday window.
    const thursdayOnly = [{ daysOfWeek: [4], startHour: 0, endHour: 23 }];
    expect(isWithinWindow(new Date('2026-09-07T09:00:00Z'), thursdayOnly)).toBe(false); // Mon
    expect(isWithinWindow(new Date('2026-09-10T09:00:00Z'), thursdayOnly)).toBe(true);  // Thu
  });

  it('handles a window that wraps past midnight', () => {
    const lateNight = [{ daysOfWeek: [], startHour: 22, endHour: 2 }];
    // 20:00 UTC = 23:00 Istanbul - inside 22:00-02:00.
    expect(isWithinWindow(new Date('2026-09-07T20:00:00Z'), lateNight)).toBe(true);
    // 09:00 UTC = 12:00 Istanbul - outside.
    expect(isWithinWindow(new Date('2026-09-07T09:00:00Z'), lateNight)).toBe(false);
  });

  it('treats an empty window list as always open', () => {
    expect(isWithinWindow(new Date('2026-09-07T03:00:00Z'), [])).toBe(true);
  });
});

describe('backoffMs', () => {
  it('grows exponentially and stays under the cap', () => {
    const max = (attempt: number) => backoffMs(attempt, { baseMs: 1000, capMs: 60_000, random: () => 0.999 });
    expect(max(1)).toBeLessThan(1000);
    expect(max(3)).toBeLessThan(4000);
    expect(max(20)).toBeLessThanOrEqual(60_000);
  });

  it('applies full jitter so recovering hosts are not hit in lockstep', () => {
    expect(backoffMs(5, { random: () => 0 })).toBe(0);
  });
});
