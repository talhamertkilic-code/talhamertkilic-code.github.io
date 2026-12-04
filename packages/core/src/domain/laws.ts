/**
 * Which laws a published text refers to - and which it amends.
 *
 * A firm follows a handful of laws closely: a data-protection practice follows
 * 6698, a fintech practice 6493 and 5549, a litigator 6100 and 2004. What it
 * needs to hear about is every instrument that touches one of them, whatever
 * the instrument's subject, and it needs to hear about it even when its own
 * relevance rules have moved that subject aside.
 *
 * Read by rule, like the compliance calendar's dates, not by a model: Turkish
 * legislation cites a law in one fixed form - "6698 sayılı Kişisel Verilerin
 * Korunması Kanunu", "4/1/1961 tarihli ve 213 sayılı Vergi Usul Kanununun" -
 * and a reader that misses a citation must miss it visibly, in a test, rather
 * than guess.
 *
 * Only laws (Kanun), for now. "31676 sayılı Resmî Gazete" is an issue number,
 * "2026/1441 sayılı Karar" a decision, "703 sayılı Kanun Hükmünde Kararname"
 * a decree; all three are the same words in a different order and all three
 * are refused here.
 */

/**
 * Bumped when the reader changes, which is what re-reads the archive:
 * `documentsToScanForLaws` selects whatever was not read by this version, so a
 * new version is a rescan of every document that has a body.
 *
 * l2 (2026-09-19): apostrophe suffixes - "Kanun'un", "Kanunu'nun".
 */
export const LAW_REF_EXTRACTOR_VERSION = 'l2';

export type LawRelation = 'amends' | 'mentions';

export interface LawReference {
  number: number;
  /** `amends` when a sentence citing it changes, adds to or repeals it. */
  relation: LawRelation;
}

/** A law number: laws run to four digits, and will for decades. */
export function isLawNumber(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 9999;
}

const CONNECTORS = new Set(['ve', 'ile', 'veya', 'ya', 'da', 'de']);
const AMENDING = /(değiştirilmiştir|eklenmiştir|yürürlükten kaldırılmıştır|ilga edilmiştir|yeniden düzenlenmiştir|madde eklenmiştir|çıkarılmıştır)/;

/** A citation: a number not preceded by a date or a slash, then "sayılı". */
const CITATION = /(?<![\d/.])(\d{1,5})\s+sayılı\s+/g;

function isCapitalised(word: string): boolean {
  const first = word.charAt(0);
  return first !== '' && first === first.toLocaleUpperCase('tr') && first !== first.toLocaleLowerCase('tr');
}

/**
 * Whether the words after "sayılı" name a law: capitalised title words (with
 * "ve", "ile" and commas between them) ending in "Kanun…", within twenty words.
 */
function namesALaw(after: string): boolean {
  const words = after.split(/\s+/).slice(0, 22);
  for (let i = 0; i < words.length; i += 1) {
    const raw = words[i] ?? '';
    const word = raw.replace(/[,;:()"“”'’]+$/u, '').replace(/^["“(]+/u, '');
    if (word === '') continue;
    // "Kanunun" and "Kanun'un" are the same word; the apostrophe is a matter of
    // house style, and the courts use it. Measured 2026-09-19 against the
    // documents in the database: 45 citations in 141 documents were missed for
    // this reason alone - every one of them in an AYM or Yargıtay decision,
    // where "2577 sayılı Kanun'un 45. maddesi" is the ordinary way to write it.
    // A firm following 2577 saw no mark on the decision that turned on it.
    // Both apostrophes, because both are typed: U+2019 and the straight one.
    if (/^Kanun\p{Ll}*(?:['’]\p{Ll}+)?$/u.test(word)) {
      // "Kanun Hükmünde Kararname" is a decree, not a law.
      const next = (words[i + 1] ?? '').replace(/[,;:.]+$/u, '');
      return next !== 'Hükmünde';
    }
    // A sentence ending before any "Kanun" is not a law's name.
    if (/[.;]$/.test(raw) && !/^\d/.test(word)) return false;
    if (CONNECTORS.has(word)) continue;
    if (!isCapitalised(word)) return false;
    // The other instruments a number is cited with.
    if (/^(Resmî|Resmi|Yönetmeli|Tebliğ|Genelge|Karar|Cumhurbaşkanlığı|Cumhurbaşkanı|Sirküler|Duyuru)/u.test(word)) return false;
  }
  return false;
}

/** The sentence around a position: from the last full stop or line break to the next. */
function sentenceAround(text: string, at: number): string {
  const before = text.slice(0, at);
  const start = Math.max(before.lastIndexOf('. '), before.lastIndexOf('\n'), -1) + 1;
  const rest = text.slice(at);
  const endRel = rest.search(/\.\s|\n/);
  return text.slice(start, endRel < 0 ? text.length : at + endRel + 1);
}

export function extractLawReferences(text: string): LawReference[] {
  const found = new Map<number, LawRelation>();
  for (const match of text.matchAll(CITATION)) {
    const number = Number(match[1]);
    if (!isLawNumber(number)) continue;
    const at = match.index ?? 0;
    const after = text.slice(at + match[0].length, at + match[0].length + 400);
    if (!namesALaw(after)) continue;
    const relation: LawRelation = AMENDING.test(sentenceAround(text, at)) ? 'amends' : 'mentions';
    if (found.get(number) !== 'amends') found.set(number, relation);
  }
  return [...found.entries()]
    .map(([number, relation]) => ({ number, relation }))
    .sort((a, b) => a.number - b.number);
}

/**
 * The laws a firm is most likely to follow, with the names they are cited by.
 * A firm may follow any law by its number; these are the ones offered by name.
 */
export const LAW_CATALOG: readonly { number: number; nameTr: string }[] = [
  { number: 213, nameTr: 'Vergi Usul Kanunu' },
  { number: 193, nameTr: 'Gelir Vergisi Kanunu' },
  { number: 488, nameTr: 'Damga Vergisi Kanunu' },
  { number: 492, nameTr: 'Harçlar Kanunu' },
  { number: 634, nameTr: 'Kat Mülkiyeti Kanunu' },
  { number: 657, nameTr: 'Devlet Memurları Kanunu' },
  { number: 1136, nameTr: 'Avukatlık Kanunu' },
  { number: 1163, nameTr: 'Kooperatifler Kanunu' },
  { number: 1567, nameTr: 'Türk Parası Kıymetini Koruma Hakkında Kanun' },
  { number: 2004, nameTr: 'İcra ve İflas Kanunu' },
  { number: 2464, nameTr: 'Belediye Gelirleri Kanunu' },
  { number: 2577, nameTr: 'İdari Yargılama Usulü Kanunu' },
  { number: 2872, nameTr: 'Çevre Kanunu' },
  { number: 2886, nameTr: 'Devlet İhale Kanunu' },
  { number: 2918, nameTr: 'Karayolları Trafik Kanunu' },
  { number: 2942, nameTr: 'Kamulaştırma Kanunu' },
  { number: 3065, nameTr: 'Katma Değer Vergisi Kanunu' },
  { number: 3194, nameTr: 'İmar Kanunu' },
  { number: 3218, nameTr: 'Serbest Bölgeler Kanunu' },
  { number: 4054, nameTr: 'Rekabetin Korunması Hakkında Kanun' },
  { number: 4447, nameTr: 'İşsizlik Sigortası Kanunu' },
  { number: 4458, nameTr: 'Gümrük Kanunu' },
  { number: 4646, nameTr: 'Doğal Gaz Piyasası Kanunu' },
  { number: 4691, nameTr: 'Teknoloji Geliştirme Bölgeleri Kanunu' },
  { number: 4721, nameTr: 'Türk Medeni Kanunu' },
  { number: 4734, nameTr: 'Kamu İhale Kanunu' },
  { number: 4735, nameTr: 'Kamu İhale Sözleşmeleri Kanunu' },
  { number: 4857, nameTr: 'İş Kanunu' },
  { number: 4875, nameTr: 'Doğrudan Yabancı Yatırımlar Kanunu' },
  { number: 5015, nameTr: 'Petrol Piyasası Kanunu' },
  { number: 5237, nameTr: 'Türk Ceza Kanunu' },
  { number: 5271, nameTr: 'Ceza Muhakemesi Kanunu' },
  { number: 5275, nameTr: 'Ceza ve Güvenlik Tedbirlerinin İnfazı Hakkında Kanun' },
  { number: 5326, nameTr: 'Kabahatler Kanunu' },
  { number: 5395, nameTr: 'Çocuk Koruma Kanunu' },
  { number: 5411, nameTr: 'Bankacılık Kanunu' },
  { number: 5510, nameTr: 'Sosyal Sigortalar ve Genel Sağlık Sigortası Kanunu' },
  { number: 5520, nameTr: 'Kurumlar Vergisi Kanunu' },
  { number: 5549, nameTr: 'Suç Gelirlerinin Aklanmasının Önlenmesi Hakkında Kanun' },
  { number: 5651, nameTr: 'İnternet Ortamında Yapılan Yayınların Düzenlenmesi ve Bu Yayınlar Yoluyla İşlenen Suçlarla Mücadele Edilmesi Hakkında Kanun' },
  { number: 5684, nameTr: 'Sigortacılık Kanunu' },
  { number: 5718, nameTr: 'Milletlerarası Özel Hukuk ve Usul Hukuku Hakkında Kanun' },
  { number: 5746, nameTr: 'Araştırma, Geliştirme ve Tasarım Faaliyetlerinin Desteklenmesi Hakkında Kanun' },
  { number: 5809, nameTr: 'Elektronik Haberleşme Kanunu' },
  { number: 5846, nameTr: 'Fikir ve Sanat Eserleri Kanunu' },
  { number: 5941, nameTr: 'Çek Kanunu' },
  { number: 6098, nameTr: 'Türk Borçlar Kanunu' },
  { number: 6100, nameTr: 'Hukuk Muhakemeleri Kanunu' },
  { number: 6102, nameTr: 'Türk Ticaret Kanunu' },
  { number: 6183, nameTr: 'Amme Alacaklarının Tahsil Usulü Hakkında Kanun' },
  { number: 6284, nameTr: 'Ailenin Korunması ve Kadına Karşı Şiddetin Önlenmesine Dair Kanun' },
  { number: 6325, nameTr: 'Hukuk Uyuşmazlıklarında Arabuluculuk Kanunu' },
  { number: 6331, nameTr: 'İş Sağlığı ve Güvenliği Kanunu' },
  { number: 6361, nameTr: 'Finansal Kiralama, Faktoring, Finansman ve Tasarruf Finansman Şirketleri Kanunu' },
  { number: 6362, nameTr: 'Sermaye Piyasası Kanunu' },
  { number: 6446, nameTr: 'Elektrik Piyasası Kanunu' },
  { number: 6493, nameTr: 'Ödeme ve Menkul Kıymet Mutabakat Sistemleri, Ödeme Hizmetleri ve Elektronik Para Kuruluşları Hakkında Kanun' },
  { number: 6502, nameTr: 'Tüketicinin Korunması Hakkında Kanun' },
  { number: 6563, nameTr: 'Elektronik Ticaretin Düzenlenmesi Hakkında Kanun' },
  { number: 6698, nameTr: 'Kişisel Verilerin Korunması Kanunu' },
  { number: 6769, nameTr: 'Sınai Mülkiyet Kanunu' },
  { number: 7036, nameTr: 'İş Mahkemeleri Kanunu' },
  { number: 7201, nameTr: 'Tebligat Kanunu' },
  { number: 7223, nameTr: 'Ürün Güvenliği ve Teknik Düzenlemeler Kanunu' },
];

/** The name a law is cited by, or "N sayılı Kanun" for one not in the catalogue. */
export function lawLabelTr(number: number): string {
  const known = LAW_CATALOG.find((l) => l.number === number);
  return known ? `${number} sayılı ${known.nameTr}` : `${number} sayılı Kanun`;
}
