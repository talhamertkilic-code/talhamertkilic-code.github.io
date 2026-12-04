import { describe, expect, it } from 'vitest';
import { LAW_CATALOG, extractLawReferences, isLawNumber, lawLabelTr } from './laws.js';

/**
 * Citations as Turkish legislation actually writes them. Each refusal below is
 * a sentence that looks like a law citation and is not one.
 */

describe('reading which laws a text cites', () => {
  it('finds a law by its number, with or without the date before it', () => {
    expect(extractLawReferences('Bu Yönetmelik, 6698 sayılı Kişisel Verilerin Korunması Kanununun 22 nci maddesine dayanılarak hazırlanmıştır.')).toEqual([
      { number: 6698, relation: 'mentions', nameTr: 'Kişisel Verilerin Korunması Kanunu' },
    ]);
    expect(
      extractLawReferences('20/6/2013 tarihli ve 6493 sayılı Ödeme ve Menkul Kıymet Mutabakat Sistemleri, Ödeme Hizmetleri ve Elektronik Para Kuruluşları Hakkında Kanunun 18 inci maddesine dayanılarak'),
    ).toEqual([
      {
        number: 6493,
        relation: 'mentions',
        nameTr:
          'Ödeme ve Menkul Kıymet Mutabakat Sistemleri, Ödeme Hizmetleri ve Elektronik Para Kuruluşları Hakkında Kanun',
      },
    ]);
  });

  it('knows an amendment from a mention', () => {
    expect(
      extractLawReferences('MADDE 1 – 4/1/1961 tarihli ve 213 sayılı Vergi Usul Kanununun 5 inci maddesinin birinci fıkrası aşağıdaki şekilde değiştirilmiştir.'),
    ).toEqual([{ number: 213, relation: 'amends', nameTr: 'Vergi Usul Kanunu' }]);
    expect(extractLawReferences('MADDE 3 – 3065 sayılı Katma Değer Vergisi Kanununa aşağıdaki geçici madde eklenmiştir.')).toEqual([
      { number: 3065, relation: 'amends', nameTr: 'Katma Değer Vergisi Kanunu' },
    ]);
    expect(extractLawReferences('5510 sayılı Kanunun 4 üncü maddesinin (c) bendi yürürlükten kaldırılmıştır.')).toEqual([
      { number: 5510, relation: 'amends', nameTr: null },
    ]);
  });

  /**
   * How the courts write it. Measured 2026-09-19 against the documents in the
   * database: 45 citations in 141 documents were missed, every one of them of
   * this shape and every one in an AYM or Yargıtay decision. A firm following
   * 2577 or 4721 saw no mark on the decision that turned on it.
   */
  it('reads a citation with an apostrophe before the suffix', () => {
    expect(extractLawReferences("2577 sayılı Kanun'un 45. maddesi uyarınca")).toEqual([
      { number: 2577, relation: 'mentions', nameTr: null },
    ]);
    // The typographic apostrophe, which is what the Gazette and the courts type.
    expect(extractLawReferences('2577 sayılı İdari Yargılama Usulü Kanunu’nun 18/6/2014 tarihli hâli')).toEqual([
      { number: 2577, relation: 'mentions', nameTr: 'İdari Yargılama Usulü Kanunu' },
    ]);
    expect(extractLawReferences("4721 sayılı Türk Medeni Kanunu'nun 1007. maddesi")).toEqual([
      { number: 4721, relation: 'mentions', nameTr: 'Türk Medeni Kanunu' },
    ]);
    expect(extractLawReferences("6100 sayılı Kanun'un 371 inci maddesinde yer alan sebepler")).toEqual([
      { number: 6100, relation: 'mentions', nameTr: null },
    ]);
    // Two laws in one sentence, the second one amending the first.
    expect(
      extractLawReferences("6831 sayılı Kanun'un 3302 sayılı Kanun ile değişik 2/b maddesi"),
    ).toEqual([
      { number: 3302, relation: 'mentions', nameTr: null },
      { number: 6831, relation: 'mentions', nameTr: null },
    ]);
  });

  /** An apostrophe does not turn a decree into a law. */
  it('still refuses a decree with the law word in its name', () => {
    expect(extractLawReferences('375 sayılı Kanun Hükmünde Kararnamenin ek 9 uncu maddesi')).toEqual([]);
    expect(extractLawReferences("375 sayılı Kanun Hükmünde Kararname'nin ek 9 uncu maddesi")).toEqual([]);
  });

  it('keeps the strongest relation when a law is cited twice', () => {
    const text = '6102 sayılı Türk Ticaret Kanununa dayanılarak. 6102 sayılı Kanunun 376 ncı maddesi değiştirilmiştir.';
    expect(extractLawReferences(text)).toEqual([
      { number: 6102, relation: 'amends', nameTr: 'Türk Ticaret Kanunu' },
    ]);
  });

  it('finds every law in a sentence that cites several', () => {
    expect(extractLawReferences('6102 sayılı Türk Ticaret Kanunu ile 6362 sayılı Sermaye Piyasası Kanunu uyarınca')).toEqual([
      { number: 6102, relation: 'mentions', nameTr: 'Türk Ticaret Kanunu' },
      { number: 6362, relation: 'mentions', nameTr: 'Sermaye Piyasası Kanunu' },
    ]);
  });

  /**
   * The name, taken from the sentence that cites it rather than from a list we
   * keep. The catalogue holds 64 laws; the documents cite far more, and a name
   * invented for the other three thousand would be a lie with a number
   * attached. Whatever case the sentence needed, the name ends in its base
   * form - "Kanununun" is the genitive of "Kanunu", "Kanunun" of "Kanun".
   */
  it('reads the law’s own name out of the citation', () => {
    const named = (text: string) => extractLawReferences(text)[0]?.nameTr;

    expect(named('5070 sayılı Elektronik İmza Kanununun 5 inci maddesi')).toBe('Elektronik İmza Kanunu');
    expect(named('2547 sayılı Yükseköğretim Kanununa göre')).toBe('Yükseköğretim Kanunu');
    // "… Hakkında Kanun" keeps its base: it is not "Kanunu".
    expect(named('5411 sayılı Bankacılık Kanununun 4 üncü maddesi')).toBe('Bankacılık Kanunu');
    expect(named('6361 sayılı Finansal Kiralama, Faktoring, Finansman ve Tasarruf Finansman Şirketleri Kanununun'))
      .toBe('Finansal Kiralama, Faktoring, Finansman ve Tasarruf Finansman Şirketleri Kanunu');
    expect(named('4708 sayılı Yapı Denetimi Hakkında Kanunun 2 nci maddesi')).toBe('Yapı Denetimi Hakkında Kanun');
    // A citation that gives only a number names nothing, and says so.
    expect(named("2577 sayılı Kanun'un 45. maddesi")).toBeNull();
    // The first naming wins: documents name a law once and then say "the Law".
    expect(named('6698 sayılı Kişisel Verilerin Korunması Kanununun 9 uncu maddesi. Aynı Kanunun 6698 sayılı Kanunun'))
      .toBe('Kişisel Verilerin Korunması Kanunu');
  });

  it('refuses an issue number, a decision, a decree and a regulation', () => {
    expect(extractLawReferences("1/12/2021 tarihli ve 31676 sayılı Resmî Gazete'de yayımlanan Ödeme Hizmetleri Yönetmeliğinin")).toEqual([]);
    expect(extractLawReferences('Kişisel Verileri Koruma Kurulunun 09/09/2026 tarihli ve 2026/1441 sayılı Kararı')).toEqual([]);
    expect(extractLawReferences('703 sayılı Kanun Hükmünde Kararname ile')).toEqual([]);
    expect(extractLawReferences('1 sayılı Cumhurbaşkanlığı Teşkilatı Hakkında Cumhurbaşkanlığı Kararnamesinin')).toEqual([]);
    expect(extractLawReferences('3 sayılı Yönetmelik hükümleri')).toEqual([]);
  });

  it('does not read a law into a sentence that ends first', () => {
    expect(extractLawReferences('Toplam 12 sayılı dosya incelendi. Kanunun amacı belirtilmiştir.')).toEqual([]);
    expect(extractLawReferences('Aynı Kanunun 12 nci maddesi değiştirilmiştir.')).toEqual([]);
  });

  it('knows a law number when it sees one', () => {
    expect(isLawNumber(6698)).toBe(true);
    expect(isLawNumber(31676)).toBe(false);
    expect(isLawNumber(0)).toBe(false);
  });

  it('names catalogued laws the way they are cited, and the rest by number', () => {
    expect(lawLabelTr(6698)).toBe('6698 sayılı Kişisel Verilerin Korunması Kanunu');
    expect(lawLabelTr(7777)).toBe('7777 sayılı Kanun');
    expect(new Set(LAW_CATALOG.map((l) => l.number)).size).toBe(LAW_CATALOG.length);
  });
});
