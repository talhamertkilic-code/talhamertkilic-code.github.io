import type { SourceEntry } from '../product';
import type { SiteCopy } from './index';

/**
 * "Weekdays 08:00–19:00 · hourly" - a source's window, in the reader's language.
 *
 * `product.ts` has the Turkish pair (`scheduleTr`, `offWindowTr`), which the
 * panel still uses; these are the same rules with the words taken from a
 * dictionary. The rules themselves stay here rather than in the dictionaries:
 * whether two windows on the same days are joined is a fact about the
 * scheduler, not a matter of language, and three copies of it would drift.
 */

type ScheduleCopy = SiteCopy['schedule'];

function dayLabel(daysOfWeek: readonly number[], s: ScheduleCopy): string {
  if (daysOfWeek.length === 0 || daysOfWeek.length === 7) return s.everyDay;
  const sorted = [...daysOfWeek].sort();
  if (sorted.join(',') === '1,2,3,4,5') return s.weekdays;
  return sorted.map((d) => s.dayShort[d] ?? '').join(', ');
}

const hour = (h: number) => `${String(h).padStart(2, '0')}:00`;

/** Windows on the same days share one day label, as in `scheduleTr`. */
export function formatSchedule(source: SourceEntry, s: ScheduleCopy): string {
  if (source.windows.length === 0) return '';
  const groups = new Map<string, string[]>();
  for (const w of source.windows) {
    const label = dayLabel(w.daysOfWeek, s);
    groups.set(label, [...(groups.get(label) ?? []), `${hour(w.startHour)}–${hour(w.endHour)}`]);
  }
  const windows = [...groups.entries()].map(([label, spans]) => `${label} ${spans.join(s.and)}`).join('; ');
  return `${windows} · ${s.rhythm(source.inWindowMinutes)}`;
}

/** Outside the window: still checked, never at night. */
export function formatOffWindow(source: SourceEntry, s: ScheduleCopy): string {
  return s.offWindow(s.rhythm(source.offWindowMinutes));
}

/** The off-window rule for the whole catalogue, stated from the catalogue. */
export function offWindowSummary(live: readonly SourceEntry[], copy: SiteCopy): string {
  if (live.length === 0) return '';
  const minutes = live.map((s) => s.offWindowMinutes);
  const rhythm = copy.schedule.rhythm;
  const gazette = live.find((s) => s.key === 'resmi-gazete');
  return copy.sources.offWindowSummary(
    rhythm(Math.min(...minutes)),
    rhythm(Math.max(...minutes)),
    gazette ? rhythm(gazette.offWindowMinutes) : null,
  );
}
