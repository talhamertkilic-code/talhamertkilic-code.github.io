import { describe, expect, it } from 'vitest';
import { translationDrift } from '@mr/ai';
import { allEnglish, englishIsStale } from './english';
import { CHANGES } from './panel-data';
import { summaryFor } from './summaries';

/**
 * The example translations pass the check the product applies to every real
 * one: no date or number the Turkish does not state.
 */
describe('the example English', () => {
  it.each(allEnglish())('$changeId $style carries every date and number over faithfully', ({ changeId, style, text }) => {
    const change = CHANGES.find((c) => c.id === changeId);
    if (!change) throw new Error(`no change ${changeId}`);
    const turkish = summaryFor(change, style, change.flash.audience);
    expect(translationDrift(`${turkish.subjectTr}\n${turkish.bodyTr}`, `${text.subject}\n${text.body}`)).toEqual([]);
  });

  it('asks for the English to be reviewed once the Turkish is edited after it', () => {
    expect(englishIsStale({ trEditedAt: null, enEditedAt: null })).toBe(false);
    expect(englishIsStale({ trEditedAt: 10, enEditedAt: null })).toBe(true);
    expect(englishIsStale({ trEditedAt: 10, enEditedAt: 5 })).toBe(true);
    expect(englishIsStale({ trEditedAt: 10, enEditedAt: 12 })).toBe(false);
  });
});
