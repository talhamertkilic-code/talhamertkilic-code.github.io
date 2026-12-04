import { describe, expect, it } from 'vitest';
import { isWithinWindow } from '../util/time.js';
import type { PublicationWindow } from './source.js';
import { hoursCoveredOn, learnWindows } from './publication-window.js';

/**
 * Observations are instants; the learner reads them in Istanbul local time,
 * because that is when the institutions actually work. Building them from a UTC
 * string would make every test quietly wrong twice a year, so they are built
 * from the offset that applies in Turkey (UTC+3, no DST since 2016).
 */
function at(date: string, hour: number): Date {
  return new Date(`${date}T${String(hour).padStart(2, '0')}:30:00+03:00`);
}

/**
 * Calendar arithmetic on the date alone. Stepping a Date by 86_400_000 ms and
 * reading `toISOString()` back would answer in UTC and slide every date built
 * from an Istanbul midnight into the previous day - which is invisible in the
 * hour assertions and silently wrong in the weekday ones.
 */
function plusDays(date: string, days: number): string {
  const noon = new Date(`${date}T12:00:00Z`);
  noon.setUTCDate(noon.getUTCDate() + days);
  return noon.toISOString().slice(0, 10);
}

/** `count` observations at the same local hour on consecutive days from `from`. */
function daily(from: string, hour: number, count: number): Date[] {
  return Array.from({ length: count }, (_, i) => at(plusDays(from, i), hour));
}

/** `count` observations at the same local hour, one week apart, from `from`. */
function weekly(from: string, hour: number, count: number): Date[] {
  return Array.from({ length: count }, (_, i) => at(plusDays(from, i * 7), hour));
}

const seed: PublicationWindow[] = [{ daysOfWeek: [], startHour: 6, endHour: 11 }];

describe('learnWindows: the guard rails', () => {
  /**
   * A window learned from four observations is worse than the guess it would
   * replace, and it would be believed just as much. Below the threshold the seed
   * survives untouched.
   */
  it('keeps the seed when there is not enough evidence', () => {
    expect(learnWindows(daily('2026-06-01', 9, 4), seed)).toEqual(seed);
    expect(learnWindows([], seed)).toEqual(seed);
  });

  it('starts learning once the threshold is reached', () => {
    const learned = learnWindows(daily('2026-06-01', 20, 20), seed);
    expect(learned).not.toEqual(seed);
  });

  /**
   * The cap is what stands between a bad histogram and a crawler that polls
   * around the clock. Without it, a source whose observations happen to smear
   * across the day would teach us to behave exactly like the thing the
   * politeness contract forbids.
   */
  it('never lets a day exceed the ceiling, however wide the observations spread', () => {
    // 96 sightings spread evenly over all 24 hours of one Monday: the widest
    // histogram there is. Uncapped, this would teach us to poll around the clock.
    const smeared = Array.from({ length: 96 }, (_, i) => at('2026-06-01', i % 24));
    const learned = learnWindows(smeared, seed, { maxHoursPerDay: 14 });

    for (let day = 0; day < 7; day += 1) {
      expect(hoursCoveredOn(learned, day)).toBeLessThanOrEqual(14);
    }
    // Monday is where the trim had to happen; asserting it landed exactly on the
    // ceiling proves the guard rail ran rather than the range being narrow anyway.
    expect(hoursCoveredOn(learned, 1)).toBe(14);
    // And the days with no observations keep the seed, untouched by any of this.
    expect(hoursCoveredOn(learned, 2)).toBe(6);
  });

  it('honours a stricter ceiling when one is given', () => {
    const smeared = Array.from({ length: 96 }, (_, i) => at('2026-06-01', i % 24));
    const learned = learnWindows(smeared, seed, { maxHoursPerDay: 8 });
    expect(hoursCoveredOn(learned, 3)).toBeLessThanOrEqual(8);
  });

  /**
   * Learning may widen a window and must never narrow it. The seed encodes what
   * a human established about the institution; ninety days of quiet is not
   * evidence that they stopped publishing in the morning.
   */
  it('never drops an hour the seed already covered', () => {
    const eveningOnly = daily('2026-06-01', 20, 40);
    const learned = learnWindows(eveningOnly, seed);
    for (const hour of [6, 7, 8, 9, 10, 11]) {
      expect(isWithinWindow(at('2026-06-03', hour), learned)).toBe(true);
    }
  });
});

describe('learnWindows: what it learns', () => {
  it('covers an hour the institution reliably publishes at but the seed missed', () => {
    const learned = learnWindows(daily('2026-06-01', 20, 40), seed);
    expect(isWithinWindow(at('2026-06-03', 20), learned)).toBe(true);
  });

  it('adds the margin, so a publication that slips by an hour is still caught', () => {
    const learned = learnWindows(daily('2026-06-01', 20, 40), seed, { marginHours: 1 });
    expect(isWithinWindow(at('2026-06-03', 19), learned)).toBe(true);
    expect(isWithinWindow(at('2026-06-03', 21), learned)).toBe(true);
  });

  /**
   * Coverage is a percentile, not a bounding box. One communique published at
   * three in the morning over three months should not buy us a nightly crawl -
   * the off-window probe exists to catch that case at a fraction of the cost.
   */
  it('lets a lone outlier fall outside the window rather than stretching it', () => {
    const observations = [...daily('2026-06-01', 15, 60), at('2026-07-04', 3)];
    const learned = learnWindows(observations, seed, { coverage: 0.95, marginHours: 0 });
    expect(isWithinWindow(at('2026-08-01', 3), learned)).toBe(false);
    expect(isWithinWindow(at('2026-08-01', 15), learned)).toBe(true);
  });

  it('handles a source that publishes across midnight', () => {
    const late = [...daily('2026-06-01', 23, 30), ...daily('2026-06-01', 0, 30)];
    const learned = learnWindows(late, [], { marginHours: 0 });
    expect(isWithinWindow(at('2026-08-01', 23), learned)).toBe(true);
    expect(isWithinWindow(at('2026-08-01', 0), learned)).toBe(true);
    expect(isWithinWindow(at('2026-08-01', 12), learned)).toBe(false);
  });

  /**
   * SPK publishes its bulletin towards the end of the week. Polling it on Monday
   * is pure cost to them and to us.
   */
  it('learns that a source only publishes on certain weekdays', () => {
    // 2026-06-04 is a Thursday; step a week at a time to stay on Thursdays.
    const learned = learnWindows(weekly('2026-06-04', 14, 30), [], { marginHours: 0 });

    expect(isWithinWindow(at('2026-06-04', 14), learned)).toBe(true);  // Thursday
    expect(isWithinWindow(at('2026-06-01', 14), learned)).toBe(false); // Monday
  });

  it('treats a source that publishes every day as an everyday source', () => {
    const learned = learnWindows(daily('2026-06-01', 10, 60), [], { marginHours: 0 });
    expect(learned).toHaveLength(1);
    expect(learned[0]?.daysOfWeek).toEqual([]);
  });

  /**
   * A single stray Sunday in three months is noise, not a schedule. If it
   * happens again the off-window probe will see it and the day will be learned;
   * one sighting must not buy a seventh day of crawling.
   */
  it('ignores a weekday seen only once', () => {
    const thursdays = weekly('2026-06-04', 14, 30);
    const learned = learnWindows([...thursdays, at('2026-06-07', 14)], [], { marginHours: 0 });
    expect(isWithinWindow(at('2026-06-14', 14), learned)).toBe(false); // Sunday
  });
});

describe('learnWindows: shape', () => {
  it('produces windows the existing window check can read', () => {
    const learned = learnWindows(daily('2026-06-01', 9, 40), seed);
    for (const w of learned) {
      expect(w.startHour).toBeGreaterThanOrEqual(0);
      expect(w.startHour).toBeLessThanOrEqual(23);
      expect(w.endHour).toBeGreaterThanOrEqual(0);
      expect(w.endHour).toBeLessThanOrEqual(23);
      expect(w.daysOfWeek.every((d) => d >= 0 && d <= 6)).toBe(true);
    }
  });

  it('does not mutate the seed it was given', () => {
    const original = structuredClone(seed);
    learnWindows(daily('2026-06-01', 20, 40), seed);
    expect(seed).toEqual(original);
  });
});

describe('hoursCoveredOn', () => {
  it('counts an inclusive window the way isWithinWindow reads it', () => {
    // 6..11 inclusive is six hours, not five.
    expect(hoursCoveredOn([{ daysOfWeek: [], startHour: 6, endHour: 11 }], 1)).toBe(6);
  });

  it('counts a window that wraps past midnight', () => {
    expect(hoursCoveredOn([{ daysOfWeek: [], startHour: 22, endHour: 2 }], 1)).toBe(5);
  });

  it('does not double-count overlapping windows', () => {
    const overlapping: PublicationWindow[] = [
      { daysOfWeek: [], startHour: 6, endHour: 11 },
      { daysOfWeek: [], startHour: 9, endHour: 14 },
    ];
    expect(hoursCoveredOn(overlapping, 1)).toBe(9); // 6..14
  });

  it('ignores windows that do not apply to the day asked about', () => {
    expect(hoursCoveredOn([{ daysOfWeek: [4], startHour: 9, endHour: 17 }], 1)).toBe(0);
  });
});
