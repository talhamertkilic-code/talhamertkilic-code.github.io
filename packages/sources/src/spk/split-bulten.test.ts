import { describe, expect, it } from 'vitest';
import { looksLikeSpkBulten, splitSpkBulten } from './split-bulten.js';

/**
 * Built from the real 2026/58 bulletin's shape rather than pasted whole: the
 * structure is what matters here, and a fixture of the full text would make the
 * test about the week of 9 September rather than about bulletins.
 */
const BULLETIN = [
  'SERMAYE PİYASASI KURULU',
  'BÜLTENİ',
  '2026/58 09/09/2026',
  'A. İZAHNAME / İHRAÇ BELGESİ ONAYLANAN SERMAYE PİYASASI ARAÇLARI',
  '1. Halka Açık Ortaklıkların Pay İhraçları',
  'Mega Metal Sanayi ve Ticaret AŞ 265.000.000 2.544.000.000',
  'Kordsa Teknik Tekstil AŞ 194.529.076 3.695.860.271,57',
  '2. Borçlanma Araçları',
  'Şeker Faktoring AŞ Tahvil/Finansman Bonosu 1.500.000.000 Nitelikli Yatırımcı',
  'NOT : Aksi belirtilmedikçe tüm parasal tutarlar TL cinsindendir.',
  '1',
  '________________________________________________________________________________',
  'MERKEZ Eskişehir Yolu 8.Km No:156 06530 ANKARA Tel: (312) 292 90 90',
  'İSTANBUL TEMSİLCİLİĞİ Harbiye Mah. Askerocağı Cad. No:15 34367 Şişli İSTANBUL',
  'B. YENİ FAALİYET İZİNLERİ',
  '1. Osmanlı Portföy BIST 30 Kaldıraçlı 2X Endeksi Hisse Senedi Yoğun (TL) Borsa',
  'Yatırım Fonu’nun kuruluşuna izin verilmesi ve katılma paylarının ihracına ilişkin',
  'izahnamenin onaylanması talebinin olumlu karşılanmasına karar verilmiştir.',
  'C. DİĞER BAŞVURU SONUÇLARI',
  '1. Bir ortaklığın pay geri alım programına ilişkin başvurusunun reddine ve',
  'ilgili ortaklığa bildirimde bulunulmasına karar verilmiştir.',
  'D. KISA',
].join('\n');

describe('SPK bülteninin bölünmesi', () => {
  it('recognises a bulletin', () => {
    expect(looksLikeSpkBulten(BULLETIN)).toBe(true);
    expect(looksLikeSpkBulten('Herhangi bir duyuru metni')).toBe(false);
  });

  it('cuts along the institution’s own lettered sections', () => {
    const sections = splitSpkBulten(BULLETIN);
    expect(sections.map((s) => s.letter)).toEqual(['A', 'B', 'C']);
    expect(sections[1]!.headingTr).toBe('YENİ FAALİYET İZİNLERİ');
  });

  it('gives every section the bulletin’s own identification', () => {
    // Every claim in a summary must be traceable to a verbatim quote in the text
    // the summariser was given. Without the header, "SPK Bülteni 2026/58" would
    // be a fact with no source in its own section.
    for (const section of splitSpkBulten(BULLETIN)) {
      expect(section.text).toContain('SERMAYE PİYASASI KURULU');
      expect(section.text).toContain('2026/58 09/09/2026');
    }
  });

  it('keeps each section’s own content and not its neighbour’s', () => {
    const [a, b, c] = splitSpkBulten(BULLETIN);
    expect(a!.text).toContain('Kordsa Teknik Tekstil');
    expect(a!.text).not.toContain('Osmanlı Portföy');
    expect(b!.text).toContain('Osmanlı Portföy');
    expect(b!.text).not.toContain('pay geri alım programına');
    expect(c!.text).toContain('pay geri alım programına');
  });

  it('drops the page furniture that repeats on every page', () => {
    // The address block appears under every page. Left in, it could be quoted as
    // though it were part of a decision - not a false claim, but the kind of
    // citation that makes a lawyer stop trusting the ones that matter.
    for (const section of splitSpkBulten(BULLETIN)) {
      expect(section.text).not.toContain('Askerocağı');
      expect(section.text).not.toContain('MERKEZ Eskişehir Yolu');
      expect(section.text).not.toMatch(/_{20,}/);
    }
  });

  it('skips a heading with nothing under it', () => {
    // "D. KISA" has no body. Summarising it would produce a sentence restating
    // the title, which reads like content and is not.
    expect(splitSpkBulten(BULLETIN).some((s) => s.letter === 'D')).toBe(false);
  });

  it('skips a section that is a signpost rather than a decision', () => {
    // Real case, bulletin 2026/58 section D: one sentence and a link. Summarised,
    // it produced a summary that failed its citation check - correctly, there
    // being nothing in it to support a claim about - and would have done so every
    // week, at the cost of a model call and a failure line in the operator's
    // report for a section that can never succeed.
    expect(splitSpkBulten(BULLETIN).some((s) => s.letter === 'E')).toBe(false);
  });

  it('keeps a short section that actually decides something', () => {
    // The signpost rule is structural - strip the links, and see whether a
    // sentence remains - precisely so that a genuinely brief decision survives
    // it. "The application was refused" is short and matters enormously.
    const short = [
      'SERMAYE PİYASASI KURULU',
      'BÜLTENİ',
      '2026/59 16/09/2026',
      'A. BAŞVURU SONUÇLARI',
      'Bir ortaklığın kayıtlı sermaye tavanı artırımı başvurusunun olumsuz',
      'karşılanmasına ve ortaklığa bildirimde bulunulmasına karar verilmiştir.',
    ].join('\n');
    expect(splitSpkBulten(short).map((s) => s.letter)).toEqual(['A']);
  });

  it('returns nothing for a document that is not a bulletin', () => {
    expect(splitSpkBulten('Tek bir duyuru metni, bölümü yok.')).toEqual([]);
  });
});
