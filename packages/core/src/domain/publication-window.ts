import type { PublicationWindow } from './source.js';
import { istanbulParts } from '../util/time.js';

/**
 * Learning when an institution actually publishes.
 *
 * A seeded window is a guess, and guesses decay: a ministry moves its bulletin
 * an hour later, a repeat issue lands in the evening, a source drifts after a
 * public holiday. Left alone, the guess quietly stops catching things and
 * nobody finds out, because a window that never opens produces no error.
 *
 * So the window is measured rather than assumed. This module turns observed
 * publication times into the window the scheduler polls in - and, just as
 * importantly, refuses to turn noisy data into round-the-clock crawling. Every
 * guard rail below exists because the failure it prevents ends the same way: an
 * institution blocks us and the product stops working for every firm at once.
 *
 * Pure, like the targeting rule, and for the same reason: the guard rails are
 * the part that must be provable, and proving them should not need a database.
 */

const HOURS_IN_DAY = 24;
const DAYS_IN_WEEK = 7;

export interface LearnWindowOptions {
  /** Below this many observations the seed is kept untouched. */
  minObservations?: number;
  /** A weekday seen fewer times than this is noise, not a schedule. */
  minObservationsPerDay?: number;
  /** Fraction of observations the learned hour range must cover. */
  coverage?: number;
  /** Hours added either side of the learned range, for a publication that slips. */
  marginHours?: number;
  /** Hard ceiling on how many hours of any one day we will poll in. */
  maxHoursPerDay?: number;
}

const DEFAULTS: Required<LearnWindowOptions> = {
  minObservations: 20,
  minObservationsPerDay: 2,
  coverage: 0.95,
  marginHours: 1,
  maxHoursPerDay: 14,
};

/** `mask[day][hour]` - the hours we are willing to poll in. */
type Mask = boolean[][];

function emptyMask(): Mask {
  return Array.from({ length: DAYS_IN_WEEK }, () => new Array<boolean>(HOURS_IN_DAY).fill(false));
}

/**
 * Recompute a source's publication window from what we have observed.
 *
 * Returns the seed unchanged when the evidence is too thin - a window learned
 * from four sightings is worse than the human guess it would replace, and it
 * would be trusted just as much.
 */
export function learnWindows(
  observations: readonly Date[],
  seed: readonly PublicationWindow[],
  options: LearnWindowOptions = {},
): PublicationWindow[] {
  const opts = { ...DEFAULTS, ...options };

  if (observations.length < opts.minObservations) return clone(seed);

  const parts = observations.map((o) => istanbulParts(o));

  // Which weekdays this source publishes on at all. Estimated separately from
  // the hour range because it needs far less data to get right, and because a
  // source that only publishes on Thursdays should not be polled on Monday.
  const perDay = new Array<number>(DAYS_IN_WEEK).fill(0);
  for (const p of parts) perDay[p.dayOfWeek] = (perDay[p.dayOfWeek] ?? 0) + 1;

  const activeDays = perDay
    .map((count, day) => ({ count, day }))
    .filter(({ count }) => count >= opts.minObservationsPerDay)
    .map(({ day }) => day);

  if (activeDays.length === 0) return clone(seed);

  const onActiveDays = parts.filter((p) => activeDays.includes(p.dayOfWeek));
  const perHour = new Array<number>(HOURS_IN_DAY).fill(0);
  for (const p of onActiveDays) perHour[p.hour] = (perHour[p.hour] ?? 0) + 1;

  const range = narrowestRangeCovering(perHour, onActiveDays.length * opts.coverage);
  const withMargin = widen(range, opts.marginHours);

  const mask = maskFrom(seed);
  for (const day of activeDays) {
    for (const hour of hoursOf(withMargin)) {
      const row = mask[day];
      if (row) row[hour] = true;
    }
  }

  enforceCeiling(mask, maskFrom(seed), perHour, opts.maxHoursPerDay);
  return maskToWindows(mask);
}

/** How many hours of a given weekday these windows cover, counting overlaps once. */
export function hoursCoveredOn(
  windows: readonly PublicationWindow[],
  dayOfWeek: number,
): number {
  const row = maskFrom(windows)[dayOfWeek];
  return row ? row.filter(Boolean).length : 0;
}

//------------------------------------------------------------------------------
// The hour range
//------------------------------------------------------------------------------

/** A circular range of hours: `length` hours starting at `start`, wrapping at 24. */
interface HourRange {
  start: number;
  length: number;
}

function hoursOf(range: HourRange): number[] {
  return Array.from({ length: range.length }, (_, i) => (range.start + i) % HOURS_IN_DAY);
}

/**
 * The shortest circular run of hours holding at least `needed` observations.
 *
 * A percentile rather than a bounding box, deliberately. One communique
 * published at three in the morning over three months must not buy a nightly
 * crawl; the off-window probe catches that case at a fraction of the cost, and
 * if it recurs it will earn its place in the window on the next pass.
 *
 * Circular because institutions publish across midnight - a 22:00-02:00 window
 * is a real shape, and a non-wrapping search would answer 22:00-23:59 and miss
 * half of it.
 */
function narrowestRangeCovering(perHour: readonly number[], needed: number): HourRange {
  let best: HourRange = { start: 0, length: HOURS_IN_DAY };
  let bestCount = -1;

  for (let length = 1; length <= HOURS_IN_DAY; length += 1) {
    for (let start = 0; start < HOURS_IN_DAY; start += 1) {
      let count = 0;
      for (let i = 0; i < length; i += 1) count += perHour[(start + i) % HOURS_IN_DAY] ?? 0;

      // Among ranges of the winning length, prefer the one holding the most
      // observations, so the window sits on the mass rather than at its edge.
      if (count >= needed && count > bestCount) {
        best = { start, length };
        bestCount = count;
      }
    }
    if (bestCount >= 0) return best;
  }

  return best;
}

/** Add `margin` hours either side, never exceeding a full day. */
function widen(range: HourRange, margin: number): HourRange {
  const length = Math.min(HOURS_IN_DAY, range.length + margin * 2);
  if (length >= HOURS_IN_DAY) return { start: 0, length: HOURS_IN_DAY };
  return { start: (range.start - margin + HOURS_IN_DAY) % HOURS_IN_DAY, length };
}

//------------------------------------------------------------------------------
// The ceiling
//------------------------------------------------------------------------------

/**
 * Trim learned hours until no day exceeds the ceiling.
 *
 * This is the guard rail that matters most. Without it a smeared histogram -
 * one bad month, one mis-parsed timestamp - would widen the window towards
 * 24 hours, and the crawler would start doing exactly what the politeness
 * contract forbids while believing it had learned something.
 *
 * Seeded hours are never trimmed: a human established those, and no amount of
 * observed quiet is evidence that an institution stopped publishing in the
 * morning. Only learned hours are given up, furthest from the busiest hour
 * first, so what survives is the part of the window carrying the most traffic.
 */
function enforceCeiling(
  mask: Mask,
  seedMask: Mask,
  perHour: readonly number[],
  maxHoursPerDay: number,
): void {
  const peak = perHour.reduce(
    (bestHour, count, hour) => (count > (perHour[bestHour] ?? 0) ? hour : bestHour),
    0,
  );

  for (let day = 0; day < DAYS_IN_WEEK; day += 1) {
    const row = mask[day];
    const seedRow = seedMask[day];
    if (!row || !seedRow) continue;

    const droppable = row
      .map((on, hour) => ({ on, hour }))
      .filter(({ on, hour }) => on && !seedRow[hour])
      .sort((a, b) => circularDistance(b.hour, peak) - circularDistance(a.hour, peak));

    let covered = row.filter(Boolean).length;
    for (const { hour } of droppable) {
      if (covered <= maxHoursPerDay) break;
      row[hour] = false;
      covered -= 1;
    }
  }
}

function circularDistance(a: number, b: number): number {
  const raw = Math.abs(a - b);
  return Math.min(raw, HOURS_IN_DAY - raw);
}

//------------------------------------------------------------------------------
// Windows <-> mask
//------------------------------------------------------------------------------

function maskFrom(windows: readonly PublicationWindow[]): Mask {
  const mask = emptyMask();
  for (const w of windows) {
    const days = w.daysOfWeek.length > 0 ? w.daysOfWeek : [0, 1, 2, 3, 4, 5, 6];
    // `endHour` is inclusive, the way isWithinWindow reads it: 6-11 is six hours.
    const length =
      w.startHour <= w.endHour
        ? w.endHour - w.startHour + 1
        : HOURS_IN_DAY - w.startHour + w.endHour + 1;

    for (const day of days) {
      const row = mask[day];
      if (!row) continue;
      for (const hour of hoursOf({ start: w.startHour, length })) row[hour] = true;
    }
  }
  return mask;
}

/**
 * Turn the mask back into the smallest set of windows that describes it.
 *
 * Days with identical hour patterns collapse into one window, and a pattern
 * shared by all seven days becomes `daysOfWeek: []` - the encoding the rest of
 * the system already uses for "every day".
 */
function maskToWindows(mask: Mask): PublicationWindow[] {
  const byPattern = new Map<string, { days: number[]; runs: HourRange[] }>();

  for (let day = 0; day < DAYS_IN_WEEK; day += 1) {
    const row = mask[day];
    if (!row || !row.some(Boolean)) continue;

    const runs = runsOf(row);
    const key = runs.map((r) => `${r.start}:${r.length}`).join(',');
    const existing = byPattern.get(key);
    if (existing) existing.days.push(day);
    else byPattern.set(key, { days: [day], runs });
  }

  const windows: PublicationWindow[] = [];
  for (const { days, runs } of byPattern.values()) {
    const daysOfWeek = days.length === DAYS_IN_WEEK ? [] : days;
    for (const run of runs) {
      windows.push({
        daysOfWeek,
        startHour: run.start,
        endHour: (run.start + run.length - 1) % HOURS_IN_DAY,
      });
    }
  }
  return windows;
}

/** Contiguous runs of covered hours, treating the day as circular. */
function runsOf(row: readonly boolean[]): HourRange[] {
  if (row.every(Boolean)) return [{ start: 0, length: HOURS_IN_DAY }];

  const runs: HourRange[] = [];
  for (let hour = 0; hour < HOURS_IN_DAY; hour += 1) {
    const previous = row[(hour - 1 + HOURS_IN_DAY) % HOURS_IN_DAY];
    if (!row[hour] || previous) continue;

    let length = 0;
    while (row[(hour + length) % HOURS_IN_DAY] && length < HOURS_IN_DAY) length += 1;
    runs.push({ start: hour, length });
  }
  return runs;
}

function clone(windows: readonly PublicationWindow[]): PublicationWindow[] {
  return windows.map((w) => ({ ...w, daysOfWeek: [...w.daysOfWeek] }));
}
