/**
 * Did this process just wake up?
 *
 * Measured on 2026-09-21: the machine running the worker slept three times in
 * one night. The process survived each time, so nothing that watches for its
 * death saw anything - and every publication window in those hours was lost.
 * From outside, a sleeping worker and an idle one look the same. From inside
 * they do not: a timer set for a minute that fires after four hours means the
 * process was frozen for the difference.
 *
 * So the worker keeps its own count, reports it with every heartbeat, and the
 * operations panel says "the worker was frozen for 4 h 12 min, 05:59-10:11"
 * instead of leaving somebody to reconstruct it from a log.
 */

export interface SleepGap {
  /** When the process noticed it had been away. */
  endedAt: string;
  minutes: number;
}

export interface SleepReport {
  /** Frozen stretches in the last 24 hours, longest first (at most five). */
  gaps24h: SleepGap[];
  /** Everything since the process started, however long ago. */
  totalGaps: number;
}

export interface SleepDetector {
  tick: () => void;
  report: () => SleepReport;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function createSleepDetector(options: {
  intervalMs: number;
  /** A tick this late counts as a freeze. Default: three intervals. */
  toleranceMs?: number;
  now?: () => number;
}): SleepDetector {
  const now = options.now ?? (() => Date.now());
  const tolerance = options.toleranceMs ?? options.intervalMs * 3;
  let last = now();
  let total = 0;
  const gaps: { endedAt: number; ms: number }[] = [];

  return {
    tick() {
      const at = now();
      const elapsed = at - last;
      last = at;
      if (elapsed <= tolerance) return;
      // The time we were meant to wait is not time lost.
      gaps.push({ endedAt: at, ms: elapsed - options.intervalMs });
      total += 1;
      // A day is all anyone asks about; older freezes are only a count.
      while (gaps.length > 0 && (gaps[0]?.endedAt ?? at) < at - DAY_MS) gaps.shift();
    },

    report() {
      const cutoff = now() - DAY_MS;
      return {
        gaps24h: gaps
          .filter((g) => g.endedAt >= cutoff)
          .sort((a, b) => b.ms - a.ms)
          .slice(0, 5)
          .map((g) => ({ endedAt: new Date(g.endedAt).toISOString(), minutes: Math.round(g.ms / 60_000) })),
        totalGaps: total,
      };
    },
  };
}
