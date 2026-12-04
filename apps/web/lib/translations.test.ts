import { describe, expect, it } from 'vitest';
import { translationDrift } from '@mr/ai';
import { CHANGES } from './panel-data';
import { summaryFor } from './summaries';
import { allTranslations, translationFor, translationIsStale } from './translations';

/**
 * The example translations pass the check the product applies to every real
 * one, in their own language: no date or number the Turkish does not state.
 */
describe('the example translations', () => {
  it.each(allTranslations())(
    '$language $changeId $style carries every date and number over faithfully',
    ({ language, changeId, style, text }) => {
      const change = CHANGES.find((c) => c.id === changeId);
      if (!change) throw new Error(`no change ${changeId}`);
      const turkish = summaryFor(change, style, change.flash.audience);
      expect(translationDrift(`${turkish.subjectTr}\n${turkish.bodyTr}`, `${text.subject}\n${text.body}`, language)).toEqual([]);
    },
  );

  it('has German wherever it has English, so no example is English-only', () => {
    const english = allTranslations().filter((t) => t.language === 'en');
    for (const { changeId, style } of english) expect(translationFor(changeId, style, 'de')).not.toBeNull();
  });

  it('asks for a translation to be reviewed once the Turkish is edited after it', () => {
    expect(translationIsStale({ trEditedAt: null, translationEditedAt: null })).toBe(false);
    expect(translationIsStale({ trEditedAt: 10, translationEditedAt: null })).toBe(true);
    expect(translationIsStale({ trEditedAt: 10, translationEditedAt: 5 })).toBe(true);
    expect(translationIsStale({ trEditedAt: 10, translationEditedAt: 12 })).toBe(false);
  });
});
