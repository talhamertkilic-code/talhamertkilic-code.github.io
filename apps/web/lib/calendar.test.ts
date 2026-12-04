import { describe, expect, it } from 'vitest';
import { extractDeadlines } from '@mr/core';
import { CALENDAR_ENTRIES, calendarRows, dateParts, daysUntil, relativeDayTr } from './calendar';
import { CHANGES } from './panel-data';

/**
 * The panel's example calendar is what the real reader finds in the example
 * texts - no more, no fewer, and the same sentences.
 */
describe('the example calendar is the reader’s', () => {
  it('matches extractDeadlines over every example text', () => {
    const read = CHANGES.flatMap((change) =>
      extractDeadlines(change.fullText, change.publishedAt).map((d) => ({
        changeId: change.id,
        kind: d.kind,
        dueOn: d.dueOn,
        basis: d.basis,
        quote: d.quote,
      })),
    );
    const byDate = (a: { dueOn: string; changeId: string }, b: { dueOn: string; changeId: string }) =>
      a.dueOn.localeCompare(b.dueOn) || a.changeId.localeCompare(b.changeId);
    expect([...CALENDAR_ENTRIES].sort(byDate)).toEqual(read.sort(byDate));
  });

  it('joins each entry to its change with the recipient count targeting gives', () => {
    const rows = calendarRows();
    expect(rows).toHaveLength(CALENDAR_ENTRIES.length);
    // The practice note reaches no client.
    expect(rows.find((r) => r.changeId === 'd-4')?.recipientCount).toBe(0);
    expect(rows.find((r) => r.changeId === 'd-1')?.recipientCount).toBeGreaterThan(0);
  });
});

describe('dates as the screen says them', () => {
  it('counts days from the fixed today, whatever the viewer’s clock or time zone', () => {
    expect(daysUntil('2026-09-21', '2026-09-14')).toBe(7);
    expect(relativeDayTr(1)).toBe('yarın');
    expect(relativeDayTr(-5)).toBe('5 gün önce');
    expect(relativeDayTr(109)).toBe('yaklaşık 4 ay kaldı');
    expect(dateParts('2027-01-01')).toMatchObject({ day: 1, monthTr: 'Ocak', weekdayTr: 'Cuma' });
  });
});
