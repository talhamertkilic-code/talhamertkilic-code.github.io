import type { PublicationWindow } from '../domain/source.js';

export const ISTANBUL_TZ = 'Europe/Istanbul';

/** Local wall-clock parts of `instant` in Istanbul, where every source publishes. */
export function istanbulParts(instant: Date): { dayOfWeek: number; hour: number } {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: ISTANBUL_TZ,
    weekday: 'short',
    hour: 'numeric',
    hour12: false,
  });
  const parts = fmt.formatToParts(instant);
  const weekday = parts.find((p) => p.type === 'weekday')?.value ?? 'Sun';
  const hourRaw = parts.find((p) => p.type === 'hour')?.value ?? '0';
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return {
    dayOfWeek: Math.max(0, days.indexOf(weekday)),
    // Intl can render midnight as "24" with hour12:false.
    hour: Number(hourRaw) % 24,
  };
}

/**
 * Is `instant` inside any of a source's publication windows?
 *
 * Outside every window we do not poll at all (design §5.2) - the single biggest
 * reduction in the load we put on these sites.
 */
export function isWithinWindow(
  instant: Date,
  windows: readonly PublicationWindow[],
): boolean {
  if (windows.length === 0) return true;
  const { dayOfWeek, hour } = istanbulParts(instant);
  return windows.some((w) => {
    if (w.daysOfWeek.length > 0 && !w.daysOfWeek.includes(dayOfWeek)) return false;
    // A window may wrap past midnight, e.g. 22:00-02:00.
    return w.startHour <= w.endHour
      ? hour >= w.startHour && hour <= w.endHour
      : hour >= w.startHour || hour <= w.endHour;
  });
}

/** Full jitter: spreads retries so a recovering host is not hit in lockstep. */
export function jitter(baseMs: number, random: () => number = Math.random): number {
  return Math.floor(random() * baseMs);
}

/** Exponential backoff with full jitter, capped. */
export function backoffMs(
  attempt: number,
  { baseMs = 1000, capMs = 300_000, random = Math.random }: { baseMs?: number; capMs?: number; random?: () => number } = {},
): number {
  const exponential = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt - 1));
  return jitter(exponential, random);
}
