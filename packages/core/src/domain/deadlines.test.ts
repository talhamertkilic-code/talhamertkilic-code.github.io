import { describe, expect, it } from 'vitest';
import { addPeriod, extractDeadlines, isComputedBasis, parseTurkishNumber, stillFound } from './deadlines.js';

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

/**
 * Sentences from the stored documents that the first reader (d1) put on the
 * calendar wrongly, measured 2026-09-19. A document recounts dates as well as
 * setting them; each of these is a date it recounts.
 */
describe('what a document recounts is not what it sets', () => {
  it('does not read a court’s voting days, or a past entry into force it cites, as dates of entry into force', () => {
    const text =
      'Anılan madde hükmü, 18.06.2026 tarihinde yapılan ilk oylamada nisap sağlanamaması üzerine 01.07.2026 ' +
      'tarihinde yapılan ikinci görüşme öncesi 20.06.2026 tarihinde yürürlüğe girmiştir.';
    // Yargıtay HGK, decided 01.07.2026. d1 found three "Yürürlük" days here.
    expect(extractDeadlines(text, '2026-07-01')).toEqual([]);
  });

  it('takes "yayımı tarihi itibari ile", and not the date the replaced procedure was published', () => {
    const text =
      'Ekte yer alan “Sosyal Güvenlik Kurumu İlaç Geri Ödeme Başvurularına İlişkin Usul ve\n' +
      'Esaslar” yayımı tarihi itibari ile yürürlüğe girecek olup, 22/01/2024 tarihinde Kurum resmi\n' +
      'internet sayfasında yayınlanan ve halen yürürlükte bulunan Sosyal Güvenlik Kurumu İlaç Geri\n' +
      'Ödeme Başvurularına İlişkin Usul ve Esaslar yürürlükten kaldırılacaktır.';
    const items = extractDeadlines(text, '2026-09-15');
    expect(items.map((i) => [i.kind, i.dueOn, i.basis])).toEqual([['effective', '2026-09-15', 'publication_date']]);
    quotesAreVerbatim(text, items);
  });

  it('reads "yayımı tarihinden itibaren yürürlüğe girer" as the day of publication', () => {
    const items = extractDeadlines('Bu Tebliğ yayımı tarihinden itibaren yürürlüğe girer.', '2026-09-10');
    expect(items.map((i) => [i.dueOn, i.basis])).toEqual([['2026-09-10', 'publication_date']]);
  });

  it('puts only the new day of an extension on the calendar', () => {
    const text =
      'Bu kapsamda, 2026 yılının ilk altı aylık döneminde yapılan ithalat işlemlerine ilişkin mükellefler tarafından ' +
      '31/7/2026 tarihine kadar ibraz edilmesi gereken Özel Amaçlı YMM Raporlarının ibraz süresi 213 sayılı Vergi Usul ' +
      'Kanununun mükerrer 227 nci maddesine istinaden 31/8/2026 tarihine kadar uzatılmıştır.';
    // GİB circular KDV-71/2026-1, published 27.07.2026.
    expect(extractDeadlines(text, '2026-07-27').map((i) => [i.kind, i.dueOn])).toEqual([['deadline', '2026-08-31']]);
  });

  it('keeps two deadlines one sentence sets when nothing is being extended', () => {
    const text =
      'bu aşımların 01.04.2027 tarihine kadar, bankanın dahil olduğu risk grubuna kullandırılan kredi sınırında aşım ' +
      'bulunması halinde ise bu aşımların 01.10.2026 tarihine kadar giderilmesine karar verilmiştir.';
    expect(extractDeadlines(text, '2026-07-30').map((i) => i.dueOn)).toEqual(['2026-10-01', '2027-04-01']);
  });

  it('does not put a date that had passed when the document appeared on the calendar as a deadline', () => {
    const text = 'bağımsız yönetim kurulu üyesi olarak seçilmesi ve anılan görevi 23.01.2026 tarihine\nkadar devam ettirmesi';
    // An SPK enforcement table, bulletin 2026/48 of 29.07.2026.
    expect(extractDeadlines(text, '2026-07-29')).toEqual([]);
    // Without a publication date there is nothing to measure it against, and it stays.
    expect(extractDeadlines(text, null).map((i) => i.dueOn)).toEqual(['2026-01-23']);
  });

  it('keeps a retroactive day, because the instrument says it applies from then', () => {
    const text = 'MADDE 4 – (1) Bu Kararın 1 inci maddesi 1/1/2026 tarihinden geçerli olmak üzere yayımı tarihinde yürürlüğe girer.';
    expect(extractDeadlines(text, '2026-09-10').map((i) => [i.dueOn, i.basis])).toEqual([
      ['2026-01-01', 'explicit_date'],
      ['2026-09-10', 'publication_date'],
    ]);
  });

  it('does not count a transition period from a day the document only recounts', () => {
    const text = [
      'Anılan hüküm 20.06.2026 tarihinde yürürlüğe girmiştir.',
      'Bankalar, bu Yönetmeliğin yürürlüğe girdiği tarihten itibaren altı ay içinde uyum sağlar.',
    ].join('\n');
    expect(extractDeadlines(text, '2026-07-01')).toEqual([]);
  });
});

describe('an article that brings its parts into force on different days', () => {
  /** The layout of BDDK's leverage ratio draft, with a real date where the draft has "xx/xx/202x". */
  const text = [
    '(2) Birinci fıkrada belirtilen Yönetmeliğe yapılan atıflar bu Yönetmeliğe yapılmış sayılır.',
    'Yürürlük',
    'MADDE 14- (1) Bu Yönetmeliğin',
    'a) 4 üncü maddesinin üçüncü fıkrası, 5 inci maddesi ve 12 nci maddesinin birinci fıkrası',
    '1/1/2027 tarihinde,',
    'b) Diğer hükümleri yayımı tarihinde,',
    'yürürlüğe girer.',
    'Yürütme',
    'MADDE 15- (1) Bu Yönetmelik hükümlerini Kurum Başkanı yürütür.',
  ].join('\n');

  it('reads the deferred day from the clause that carries it, with the verb that gives it effect', () => {
    const items = extractDeadlines(text, '2026-09-10');
    expect(items.map((i) => [i.dueOn, i.basis])).toEqual([
      ['2026-09-10', 'publication_date'],
      ['2027-01-01', 'explicit_date'],
    ]);
    quotesAreVerbatim(text, items);
    const deferred = items.find((i) => i.dueOn === '2027-01-01');
    expect(deferred?.quote.startsWith('a) 4 üncü maddesinin')).toBe(true);
    expect(deferred?.quote.endsWith('yürürlüğe girer.')).toBe(true);
  });

  it('sets no day for a draft, which has neither a date nor a publication', () => {
    expect(extractDeadlines(text.replace('1/1/2027', 'xx/xx/202x'), null)).toEqual([]);
  });

  it('does not reach back across a blank line into another paragraph', () => {
    const separate = 'a) Özelleştirme işlemlerinin 31/12/2028 tarihine kadar tamamlanmasına,\n\nb) Bu Karar yayımı tarihinde yürürlüğe girer.';
    const items = extractDeadlines(separate, '2026-09-18');
    expect(items.map((i) => [i.kind, i.dueOn, i.quote])).toEqual([
      ['effective', '2026-09-18', 'Bu Karar yayımı tarihinde yürürlüğe girer.'],
      ['deadline', '2028-12-31', 'Özelleştirme işlemlerinin 31/12/2028 tarihine kadar tamamlanmasına,'],
    ]);
  });
});

describe('re-reading an archived document from the sentences it kept', () => {
  it('keeps what the reader still finds and lets go of what it no longer does', () => {
    const court =
      'Anılan madde hükmü, 18.06.2026 tarihinde yapılan ilk oylamada nisap sağlanamaması üzerine 01.07.2026 ' +
      'tarihinde yapılan ikinci görüşme öncesi 20.06.2026 tarihinde yürürlüğe girmiştir.';
    expect(
      stillFound(
        [
          { kind: 'effective', dueOn: '2026-06-18', quote: court },
          { kind: 'effective', dueOn: '2026-06-20', quote: court },
          { kind: 'effective', dueOn: '2026-07-01', quote: court },
        ],
        '2026-07-01',
      ),
    ).toEqual([false, false, false]);

    expect(
      stillFound(
        [
          { kind: 'effective', dueOn: '2026-09-18', quote: 'Bu Karar yayımı tarihinde yürürlüğe girer.' },
          { kind: 'deadline', dueOn: '2028-12-31', quote: '3) Özelleştirme işlemlerinin 31/12/2028 tarihine kadar tamamlanmasına,' },
        ],
        '2026-09-18',
      ),
    ).toEqual([true, true]);
  });

  it('still counts a transition period from the entry into force kept beside it', () => {
    expect(
      stillFound(
        [
          { kind: 'effective', dueOn: '2027-03-18', quote: 'Bu Yönetmelik yayımı tarihinden altı ay sonra yürürlüğe girer.' },
          {
            kind: 'deadline',
            dueOn: '2028-09-18',
            quote:
              'Hizmet sağlayıcının, bu Yönetmeliğe uygun raporlama sistemlerinin kurulması işlemlerini bu Yönetmeliğin ' +
              'yürürlüğe girdiği tarihten itibaren on sekiz ay içinde tamamlaması gerekir.',
          },
        ],
        '2026-09-18',
      ),
    ).toEqual([true, true]);
  });
});
