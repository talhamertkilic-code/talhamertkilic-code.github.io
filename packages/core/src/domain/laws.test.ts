import { describe, expect, it } from 'vitest';
import { LAW_CATALOG, extractLawReferences, isLawNumber, lawLabelTr } from './laws.js';

/**
 * Citations as Turkish legislation actually writes them. Each refusal below is
 * a sentence that looks like a law citation and is not one.
 */

describe('reading which laws a text cites', () => {
  it('finds a law by its number, with or without the date before it', () => {
    expect(extractLawReferences('Bu Yönetmelik, 6698 sayılı Kişisel Verilerin Korunması Kanununun 22 nci maddesine dayanılarak hazırlanmıştır.')).toEqual([
      { number: 6698, relation: 'mentions' },
    ]);
    expect(
      extractLawReferences('20/6/2013 tarihli ve 6493 sayılı Ödeme ve Menkul Kıymet Mutabakat Sistemleri, Ödeme Hizmetleri ve Elektronik Para Kuruluşları Hakkında Kanunun 18 inci maddesine dayanılarak'),
    ).toEqual([{ number: 6493, relation: 'mentions' }]);
  });

  it('knows an amendment from a mention', () => {
    expect(
      extractLawReferences('MADDE 1 – 4/1/1961 tarihli ve 213 sayılı Vergi Usul Kanununun 5 inci maddesinin birinci fıkrası aşağıdaki şekilde değiştirilmiştir.'),
    ).toEqual([{ number: 213, relation: 'amends' }]);
    expect(extractLawReferences('MADDE 3 – 3065 sayılı Katma Değer Vergisi Kanununa aşağıdaki geçici madde eklenmiştir.')).toEqual([
      { number: 3065, relation: 'amends' },
    ]);
    expect(extractLawReferences('5510 sayılı Kanunun 4 üncü maddesinin (c) bendi yürürlükten kaldırılmıştır.')).toEqual([
      { number: 5510, relation: 'amends' },
    ]);
  });

  it('keeps the strongest relation when a law is cited twice', () => {
    const text = '6102 sayılı Türk Ticaret Kanununa dayanılarak. 6102 sayılı Kanunun 376 ncı maddesi değiştirilmiştir.';
    expect(extractLawReferences(text)).toEqual([{ number: 6102, relation: 'amends' }]);
  });

  it('finds every law in a sentence that cites several', () => {
    expect(extractLawReferences('6102 sayılı Türk Ticaret Kanunu ile 6362 sayılı Sermaye Piyasası Kanunu uyarınca')).toEqual([
      { number: 6102, relation: 'mentions' },
      { number: 6362, relation: 'mentions' },
    ]);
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
