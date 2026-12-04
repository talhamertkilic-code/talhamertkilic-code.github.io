import { describe, expect, it } from 'vitest';
import {
  MIN_QUOTE_LENGTH,
  extractFactualTokens,
  normaliseForMatch,
  unsupportedFacts,
  verifyAll,
  verifyCitation,
} from './citations.js';

/** A real fragment from the payments regulation amendment of 4 September 2026. */
const SOURCE = `MADDE 1- 1/12/2021 tarihli ve 31676 sayılı Resmî Gazete'de yayımlanan Ödeme
Hizmetleri ve Elektronik Para İhracı ile Ödeme Hizmeti Sağlayıcıları Hakkında
Yönetmeliğin 41 inci maddesinin dördüncü fıkrasının ikinci cümlesinde yer alan
"Uzaktan iletişim aracı ile müşterinin" ibaresinden sonra gelmek üzere
"biyometrik yöntemlerle veya elektronik kimlik doğrulama kabiliyetini haiz kimlik
belgeleriyle" ibareleri eklenmiştir.
MADDE 2- Bu Yönetmelik yayımı tarihinde yürürlüğe girer.`;

describe('verifyCitation', () => {
  it('accepts a quote that is really in the source', () => {
    const verdict = verifyCitation({ quote: 'biyometrik yöntemlerle veya elektronik kimlik' }, SOURCE);
    expect(verdict.verified).toBe(true);
  });

  it('accepts a quote whose line breaks differ from the source', () => {
    // The model renders the passage as one line; the page wraps it. Rejecting
    // that would throw out honest quotes.
    const verdict = verifyCitation(
      { quote: 'Ödeme Hizmetleri ve Elektronik Para İhracı ile Ödeme Hizmeti Sağlayıcıları' },
      SOURCE,
    );
    expect(verdict.verified).toBe(true);
  });

  it('accepts a quote using different quote and dash characters', () => {
    // Turkish legal text mixes ’ ‘ “ ” – — freely between the page and any
    // rendering of it, and those are not substantive differences.
    const verdict = verifyCitation({ quote: '“Uzaktan iletişim aracı ile müşterinin”' }, SOURCE);
    expect(verdict.verified).toBe(true);
  });

  it('reports where in the source the quote sits, for highlighting', () => {
    const verdict = verifyCitation({ quote: 'yürürlüğe girer' }, SOURCE);
    if (!verdict.verified) throw new Error('expected verified');
    expect(verdict.startOffset).toBeGreaterThan(0);
    expect(verdict.endOffset).toBeGreaterThan(verdict.startOffset);
  });

  it('rejects a fabricated provision', () => {
    // The failure mode models actually have: fluent text describing a rule that
    // is simply not in the document.
    const verdict = verifyCitation(
      { quote: 'otuz gün içinde Kuruma bildirimde bulunulması zorunludur' },
      SOURCE,
    );
    expect(verdict).toEqual({ verified: false, reason: 'not_found' });
  });

  it('rejects a quote too short to be evidence', () => {
    // A three-word "quote" matches by accident and proves nothing.
    expect(verifyCitation({ quote: 'MADDE 1' }, SOURCE)).toEqual({
      verified: false,
      reason: 'too_short',
    });
    expect(MIN_QUOTE_LENGTH).toBeGreaterThanOrEqual(15);
  });

  it('rejects an empty quote', () => {
    expect(verifyCitation({ quote: '   ' }, SOURCE)).toEqual({ verified: false, reason: 'empty' });
  });
});

describe('verifyAll', () => {
  it('passes only when every citation checks out', () => {
    const result = verifyAll(
      [
        { quote: 'biyometrik yöntemlerle veya elektronik kimlik' },
        { quote: 'Bu Yönetmelik yayımı tarihinde yürürlüğe girer' },
      ],
      SOURCE,
    );
    expect(result.allVerified).toBe(true);
  });

  it('fails the whole summary when one citation is invented', () => {
    // One fabricated provision among three accurate ones is still a fabricated
    // provision, and the reader cannot tell which is which.
    const result = verifyAll(
      [
        { quote: 'biyometrik yöntemlerle veya elektronik kimlik' },
        { quote: 'idari para cezası uygulanır ve faaliyet izni iptal edilir' },
      ],
      SOURCE,
    );
    expect(result.allVerified).toBe(false);
    expect(result.failedQuotes).toHaveLength(1);
    expect(result.failedQuotes[0]).toContain('idari para cezası');
  });

  it('fails a summary that cites nothing at all', () => {
    // Unsourced text is exactly what this gate exists to stop.
    expect(verifyAll([], SOURCE).allVerified).toBe(false);
  });

  it('survives a weak citation as long as a real one is present', () => {
    // A live run produced "Sayı : 33360" alongside good quotes. It is true, it is
    // in the document, and it proves nothing - sloppy, not dishonest. Discarding
    // the whole summary for that would cost a lawyer a real document in order to
    // punish a formatting habit.
    const result = verifyAll(
      [
        { quote: 'Sayı : 33360' },
        { quote: 'biyometrik yöntemlerle veya elektronik kimlik' },
      ],
      SOURCE,
    );
    expect(result.allVerified).toBe(true);
  });

  it('still fails when a weak citation is the only one', () => {
    // Tolerating weak quotes must not amount to accepting no evidence.
    expect(verifyAll([{ quote: 'MADDE 2' }], SOURCE).allVerified).toBe(false);
  });

  it('reports only fabrications, not weak quotes, as failures', () => {
    // The reviewer needs to see the dangerous ones, undiluted.
    const result = verifyAll(
      [
        { quote: 'Sayı : 33360' },
        { quote: 'biyometrik yöntemlerle veya elektronik kimlik' },
        { quote: 'otuz gün içinde Kuruma bildirim yapılması zorunludur' },
      ],
      SOURCE,
    );
    expect(result.allVerified).toBe(false);
    expect(result.failedQuotes).toEqual(['otuz gün içinde Kuruma bildirim yapılması zorunludur']);
  });
});

describe('extractFactualTokens', () => {
  it('picks up dates, amounts and article references', () => {
    const tokens = extractFactualTokens(SOURCE);
    expect(tokens).toContain('1/12/2021');
    expect(tokens).toContain('31676');
    expect(tokens.some((t) => t.startsWith('MADDE'))).toBe(true);
  });

  it('reads Turkish thousands separators as one number', () => {
    // 256.357 is an amount, not "256" and "357".
    expect(extractFactualTokens('idari para cezası 256.357 TL')).toContain('256.357');
  });
});

describe('unsupportedFacts', () => {
  it('accepts a summary whose numbers all come from the source', () => {
    const summary = '1/12/2021 tarihli ve 31676 sayılı Yönetmelikte değişiklik yapıldı.';
    expect(unsupportedFacts(summary, SOURCE)).toEqual([]);
  });

  it('catches an amount the source never states', () => {
    // Drift in a figure is where a summary does the most damage: a client acts
    // on a number that does not exist.
    const summary = 'İhlal halinde 256.357 TL idari para cezası uygulanır.';
    // Reported with its unit: "256.357 TL" tells the reviewer what kind of fact
    // is unsupported, where a bare number would not.
    expect(unsupportedFacts(summary, SOURCE)).toContain('256.357 TL');
  });

  it('reports an unsupported figure once, not twice', () => {
    // Without de-duplication the same amount surfaces as both "256.357 TL" and
    // "256.357", and a reviewer cannot tell whether that is one problem or two.
    const found = unsupportedFacts('Ceza 256.357 TL olarak belirlendi.', SOURCE);
    expect(found.filter((f) => f.includes('256.357'))).toHaveLength(1);
  });

  it('catches a deadline that was invented', () => {
    // The most damaging drift of all: a client diarises a date that does not
    // exist. A number carrying a unit is checked however small it is.
    expect(unsupportedFacts('Bildirim 60 gün içinde yapılmalıdır.', SOURCE)).toContain('60 gün');
  });

  it('catches an invented penalty amount even when small', () => {
    expect(unsupportedFacts('50 TL harç alınır.', SOURCE)).toContain('50 TL');
  });

  it('accepts a deadline the source really states', () => {
    const source = 'Bildirim otuz gün içinde, en geç 30 gün içinde yapılır.';
    expect(unsupportedFacts('Süre 30 gün.', source)).toEqual([]);
  });

  it('ignores small integers, which are ordinary prose', () => {
    // "üç madde", "iki taraf" would otherwise produce constant noise.
    expect(unsupportedFacts('Yönetmelik 3 madde içeriyor.', SOURCE)).toEqual([]);
  });
});

describe('normaliseForMatch', () => {
  it('folds quote and dash variants without touching the words', () => {
    expect(normaliseForMatch('“müşterinin”')).toBe('"müşterinin"');
    expect(normaliseForMatch('ibare—den')).toBe('ibare-den');
  });

  it('leaves Turkish letters exactly as they are', () => {
    // Folding İ/ı here would let a wrong word pass as a match.
    expect(normaliseForMatch('İŞLEM ığü')).toBe('İŞLEM ığü');
  });
});
