import { describe, expect, it } from 'vitest';
import { addPeriod, extractDeadlines, isComputedBasis, parseTurkishNumber } from './deadlines.js';

/**
 * The compliance calendar's reader, against sentences written the way the
 * Resmî Gazete writes them.
 *
 * Two properties are pinned above all: every date found is traceable to a
 * sentence that is really in the text, and a date the text does not give is not
 * found. A calendar with a wrong date on it is worse than one with a gap.
 */

function quotesAreVerbatim(text: string, items: ReturnType<typeof extractDeadlines>): void {
  for (const item of items) {
    expect(text.slice(item.startOffset, item.endOffset)).toBe(item.quote);
  }
}

describe('numbers and periods', () => {
  it('reads the number words legislation uses', () => {
    expect(parseTurkishNumber('altı')).toBe(6);
    expect(parseTurkishNumber('on iki')).toBe(12);
    expect(parseTurkishNumber('onbeş')).toBe(15);
    expect(parseTurkishNumber('otuz')).toBe(30);
    expect(parseTurkishNumber('yüz seksen')).toBe(180);
    expect(parseTurkishNumber('iki yüz yetmiş')).toBe(270);
    expect(parseTurkishNumber('90')).toBe(90);
    expect(parseTurkishNumber('birkaç')).toBeNull();
  });

  it('counts months to the same day, or the month’s last day', () => {
    expect(addPeriod('2026-08-31', 6, 'ay')).toBe('2027-02-28');
    expect(addPeriod('2027-01-01', 6, 'ay')).toBe('2027-07-01');
    expect(addPeriod('2026-09-09', 30, 'gün')).toBe('2026-10-09');
    expect(addPeriod('2024-02-29', 1, 'yıl')).toBe('2025-02-28');
  });
});

describe('entry into force', () => {
  it('takes the date written in the article, and not the date of the instrument it amends', () => {
    const text = [
      'MADDE 1 — 1/12/2021 tarihli ve 31676 sayılı Resmî Gazete’de yayımlanan Yönetmeliğin 12 nci maddesi değiştirilmiştir.',
      'MADDE 3 — Bu Yönetmelik 1/1/2027 tarihinde yürürlüğe girer.',
      'MADDE 4 — Bu Yönetmelik hükümlerini Türkiye Cumhuriyet Merkez Bankası Başkanı yürütür.',
    ].join('\n');

    const items = extractDeadlines(text, '2026-09-04');

    expect(items).toEqual([
      expect.objectContaining({
        kind: 'effective',
        dueOn: '2027-01-01',
        basis: 'explicit_date',
        quote: 'Bu Yönetmelik 1/1/2027 tarihinde yürürlüğe girer.',
      }),
    ]);
    quotesAreVerbatim(text, items);
  });

  it('reads a written-out date', () => {
    const items = extractDeadlines('MADDE 5 – (1) Bu Tebliğ 1 Ocak 2027 tarihinde yürürlüğe girer.', null);
    expect(items.map((i) => i.dueOn)).toEqual(['2027-01-01']);
  });

  it('uses the publication date for "yayımı tarihinde"', () => {
    const items = extractDeadlines('c) Bu Karar yayımı tarihinde yürürlüğe girer.', '2026-09-09');
    expect(items).toEqual([
      expect.objectContaining({ kind: 'effective', dueOn: '2026-09-09', basis: 'publication_date', quote: 'Bu Karar yayımı tarihinde yürürlüğe girer.' }),
    ]);
  });

  it('counts a period from publication, and says the date is computed', () => {
    const items = extractDeadlines('MADDE 9 – (1) Bu Yönetmelik yayımı tarihinden itibaren altı ay sonra yürürlüğe girer.', '2026-08-31');
    expect(items).toEqual([expect.objectContaining({ dueOn: '2027-02-28', basis: 'after_publication' })]);
    expect(isComputedBasis('after_publication')).toBe(true);
  });

  it('finds both days when one sentence sets two', () => {
    const text =
      'MADDE 12 – (1) Bu Yönetmeliğin 5 inci maddesi 1/7/2027 tarihinde, diğer hükümleri yayımı tarihinde yürürlüğe girer.';
    const items = extractDeadlines(text, '2026-09-10');
    expect(items.map((i) => [i.dueOn, i.basis])).toEqual([
      ['2026-09-10', 'publication_date'],
      ['2027-07-01', 'explicit_date'],
    ]);
    quotesAreVerbatim(text, items);
  });

  it('reads "yayımını izleyen ayın başında"', () => {
    const items = extractDeadlines('Bu Tebliğ yayımını izleyen ayın başında yürürlüğe girer.', '2026-12-15');
    expect(items).toEqual([expect.objectContaining({ dueOn: '2027-01-01', basis: 'following_period' })]);
  });

  it('without a publication date, sets no date that depends on one', () => {
    expect(extractDeadlines('Bu Karar yayımı tarihinde yürürlüğe girer.', null)).toEqual([]);
  });
});

describe('things to do by a date', () => {
  it('takes "tarihine kadar" wherever it stands', () => {
    const text = 'GEÇİCİ MADDE 1 – (1) Bankalar, sistemlerini 31/12/2026 tarihine kadar bu Yönetmeliğe uygun hâle getirir.';
    const items = extractDeadlines(text, '2026-09-01');
    expect(items).toEqual([
      expect.objectContaining({
        kind: 'deadline',
        dueOn: '2026-12-31',
        quote: 'Bankalar, sistemlerini 31/12/2026 tarihine kadar bu Yönetmeliğe uygun hâle getirir.',
      }),
    ]);
  });

  it('counts a transition period from the one day the instrument enters into force', () => {
    const text = [
      'GEÇİCİ MADDE 5 – (1) Ödeme hizmeti sağlayıcıları, bu Yönetmeliğin yürürlüğe girdiği tarihten itibaren altı ay içinde süreçlerini uygun hâle getirir.',
      'MADDE 3 – (1) Bu Yönetmelik 1/1/2027 tarihinde yürürlüğe girer.',
    ].join('\n');
    const items = extractDeadlines(text, '2026-09-04');
    expect(items.map((i) => [i.kind, i.dueOn, i.basis])).toEqual([
      ['effective', '2027-01-01', 'explicit_date'],
      ['deadline', '2027-07-01', 'after_effective'],
    ]);
    quotesAreVerbatim(text, items);
  });

  it('leaves the amendment’s quotation marks out of the quote', () => {
    const text = [
      'MADDE 2 — Aynı Yönetmeliğe aşağıdaki geçici madde eklenmiştir.',
      '',
      '"GEÇİCİ MADDE 5 — (1) Sağlayıcılar, bu Yönetmeliğin yürürlüğe girdiği tarihten itibaren altı ay içinde uyum sağlar."',
      '',
      'MADDE 3 — Bu Yönetmelik 1/1/2027 tarihinde yürürlüğe girer.',
    ].join('\n');
    const [, transition] = extractDeadlines(text, '2026-09-04');
    expect(transition?.quote).toBe(
      'Sağlayıcılar, bu Yönetmeliğin yürürlüğe girdiği tarihten itibaren altı ay içinde uyum sağlar.',
    );
    quotesAreVerbatim(text, extractDeadlines(text, '2026-09-04'));
  });

  /** "Which entry into force?" has no answer, so no date is invented for it. */
  it('does not count from entry into force when the instrument enters into force on more than one day', () => {
    const text = [
      'Yükümlüler, bu Yönetmeliğin yürürlüğe girdiği tarihten itibaren altı ay içinde uyum sağlar.',
      'Bu Yönetmeliğin 5 inci maddesi 1/7/2027 tarihinde, diğer hükümleri yayımı tarihinde yürürlüğe girer.',
    ].join('\n');
    const items = extractDeadlines(text, '2026-09-10');
    expect(items.filter((i) => i.kind === 'deadline')).toEqual([]);
  });

  /** A period from an event the text does not date is a duty, not a calendar entry. */
  it('leaves out a period counted from an undated event', () => {
    const text =
      'b) İstisna kapsamında olup da sonradan bu kriterleri aşan veri sorumluları, kriterlerin aşıldığı tarihten itibaren otuz gün içinde Sicile kayıt olmak zorundadır.';
    expect(extractDeadlines(text, '2026-09-09')).toEqual([]);
  });

  it('finds nothing in a text that sets no date', () => {
    const text =
      'MADDE 2 — Kira bedelinin belirlenmesinde esas alınacak değişim oranı, tüketici fiyat endeksinin on iki aylık ortalamalara göre değişim oranıdır.\n' +
      'GEÇİCİ MADDE 4 — (1) Bu maddenin yürürlüğe girdiği tarihten önce kurulmuş olan müşteri ilişkileri bakımından uygulanmaz.';
    expect(extractDeadlines(text, '2026-09-02')).toEqual([]);
  });

  it('refuses an impossible date rather than rolling it over', () => {
    expect(extractDeadlines('Bu Yönetmelik 31/2/2027 tarihinde yürürlüğe girer.', null)).toEqual([]);
  });
});
