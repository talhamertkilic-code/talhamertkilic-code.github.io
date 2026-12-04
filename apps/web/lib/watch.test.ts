import { describe, expect, it } from 'vitest';
import { LAW_CATALOG as CORE_CATALOG, extractLawReferences } from '@mr/core';
import { LAW_CATALOG, lawLabelTr, searchLaws } from './laws';
import { CHANGES } from './panel-data';

/** The watch list's examples say what the real reader would. */
describe('the example watch list', () => {
  it('cites exactly the laws the reader finds in each example text', () => {
    for (const change of CHANGES) {
      expect(change.lawRefs, change.id).toEqual(extractLawReferences(change.fullText));
    }
  });

  it('offers the same laws by name as the product does', () => {
    expect(LAW_CATALOG).toEqual(CORE_CATALOG);
  });

  it('finds a law by its number or a word of its name', () => {
    expect(searchLaws('669').map((l) => l.number)).toEqual([6698]);
    expect(searchLaws('borçlar').map((l) => l.number)).toEqual([6098]);
    expect(searchLaws('')).toEqual([]);
    expect(lawLabelTr(6493)).toMatch(/^6493 sayılı Ödeme ve Menkul Kıymet/);
  });
});
