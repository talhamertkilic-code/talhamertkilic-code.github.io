/**
 * What every institution's list page produces, once the site-specific markup is
 * off it.
 *
 * The Gazette needed its own shape because a gazette issue is a structured
 * document with sections and item types. Everything else publishes the same
 * four things in a different order: a title, a link, a date, and its own
 * reference number. Naming that shape once is what lets a new institution be a
 * parser and a row rather than another pipeline.
 *
 * Every field except title and url is nullable, and that is a decision rather
 * than laziness: several of these lists give a date with no reference, and
 * several give a reference inside the title with no date column. A parser that
 * had to invent the missing one would be guessing on the record, and the
 * guess would end up in front of a lawyer as fact.
 */
export interface AnnouncementItem {
  /** As published, with entities decoded and whitespace collapsed. */
  title: string;
  /** Absolute. Points at the detail page, or straight at a PDF. */
  url: string;
  /** `YYYY-MM-DD` when the list states one, null when it does not. */
  publishedAt: string | null;
  /**
   * The institution's own number - `2026/1491`, `2026/58`. What a lawyer cites
   * and what we deduplicate against, which is why a wrong one is worse than none.
   */
  officialRef: string | null;
  /** The department that issued it, when the list says. Context, never required. */
  unitTr: string | null;
  /** A link to a PDF is read differently from a link to a page. */
  isPdf: boolean;
  /**
   * The item's own content, when the list already carried it.
   *
   * Some institutions publish through an API whose list response includes each
   * post in full - MASAK's WordPress endpoint returns the whole announcement
   * body alongside its title. Fetching the item again to read what is already in
   * hand would be a request per item spent to learn nothing, against a host we
   * promised to be light on. So the list hands the body over, and the pass reads
   * it without asking.
   *
   * Absent - the normal case - the item is fetched from its URL.
   */
  inlineHtml?: string;
  /**
   * Only the title can be read; the document itself must not be fetched.
   *
   * For an institution whose list is open and whose documents are not - Sanayi
   * Bakanlığı serves its list from an unguarded API host and its files from a
   * WAF that rejects us. The item becomes a notice built from its title, with no
   * request made for the document at all: going around the WAF by some other
   * route is exactly what this flag exists to rule out.
   */
  titleOnly?: boolean;
}

/* ------------------------------------------------------------------ *
 * Shared text handling
 * ------------------------------------------------------------------ */

/**
 * Named entities, as these institutions actually emit them.
 *
 * The first version knew six - amp, lt, gt, quot, apos, nbsp - which is the set
 * every tutorial lists and almost none of what a Turkish government CMS writes.
 * Measured 2026-09-12 across the recorded fixtures: `&uuml;` ninety-nine times,
 * `&rsquo;` sixty-five, then `&hellip;`, `&ldquo;`, `&rdquo;`, `&ouml;`,
 * `&ccedil;`, all passed through undecoded.
 *
 * That is not cosmetic. It put "T&uuml;rkiye Cumhuriyeti Emekli Sandığı
 * Kanunu&rsquo;nun" in front of the classifier, and every citation check is a
 * verbatim search: a summary quoting "Türkiye" does not match a body that says
 * "T&uuml;rkiye", so correct summaries fail verification and it looks like the
 * model's fault.
 *
 * So the table covers Latin-1, the typographic punctuation, and the Turkish
 * letters that have HTML5 names of their own.
 */
const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',

  // Turkish letters with names of their own (HTML5).
  gbreve: 'ğ', Gbreve: 'Ğ', scedil: 'ş', Scedil: 'Ş', inodot: 'ı', imath: 'ı', Idot: 'İ',

  // Latin-1, which is where ç, ö and ü live.
  ccedil: 'ç', Ccedil: 'Ç', ouml: 'ö', Ouml: 'Ö', uuml: 'ü', Uuml: 'Ü',
  acirc: 'â', Acirc: 'Â', icirc: 'î', Icirc: 'Î', ucirc: 'û', Ucirc: 'Û',
  ecirc: 'ê', ocirc: 'ô', agrave: 'à', aacute: 'á', eacute: 'é', egrave: 'è',
  iacute: 'í', oacute: 'ó', uacute: 'ú', auml: 'ä', Auml: 'Ä', euml: 'ë',
  iuml: 'ï', atilde: 'ã', ntilde: 'ñ', aring: 'å', szlig: 'ß',
  times: '×', divide: '÷', deg: '°', plusmn: '±', micro: 'µ', para: '¶',
  sect: '§', copy: '©', reg: '®', laquo: '«', raquo: '»', middot: '·',
  frac12: '½', frac14: '¼', frac34: '¾', sup1: '¹', sup2: '²', sup3: '³',
  ordf: 'ª', ordm: 'º', cent: '¢', pound: '£', euro: '€', yen: '¥', shy: '',

  // Typographic punctuation - the quotes and dashes legal text is full of.
  lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„',
  ndash: '–', mdash: '—', hellip: '…', bull: '•', prime: '′', Prime: '″',
  lsaquo: '‹', rsaquo: '›', trade: '™', dagger: '†', Dagger: '‡', permil: '‰',
  ensp: ' ', emsp: ' ', thinsp: ' ', zwnj: '', zwj: '', lrm: '', rlm: '',
};

/**
 * Decode HTML entities, including the numeric ones these sites lean on.
 *
 * Not optional politeness. SGK sends `Say&#x131;l&#x131;` for "Sayılı" and KVKK
 * sends `&quot;` inside decision titles; left encoded, a title reaches the
 * lawyer's screen as mojibake and, worse, fails to match itself on the next
 * pass so the same announcement is stored twice.
 */
export function decodeEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    // Exact case first. Entity names are case-sensitive - `&Uuml;` is Ü and
    // `&uuml;` is ü - and the first version lowercased every name before looking
    // it up, which would have printed every capital Ü, Ç and Ö in a title as its
    // small letter. The lowercase fallback stays only for sites that write
    // `&NBSP;` and mean the obvious thing.
    .replace(
      /&([a-zA-Z][a-zA-Z0-9]{1,9});/g,
      (whole, name: string) => ENTITIES[name] ?? ENTITIES[name.toLowerCase()] ?? whole,
    );
}

/** Strip tags, decode entities, collapse whitespace. The order matters. */
export function plainText(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

export function absoluteUrl(href: string, base: string): string {
  try {
    return new URL(decodeEntities(href.trim()), base).toString();
  } catch {
    return href;
  }
}

export function isPdfUrl(url: string): boolean {
  return /\.pdf(\?|#|$)/i.test(url);
}

/* ------------------------------------------------------------------ *
 * Dates
 * ------------------------------------------------------------------ */

const MONTHS_TR: Record<string, string> = {
  ocak: '01', şubat: '02', subat: '02', mart: '03', nisan: '04',
  mayıs: '05', mayis: '05', haziran: '06', temmuz: '07',
  ağustos: '08', agustos: '08', eylül: '09', eylul: '09',
  ekim: '10', kasım: '11', kasim: '11', aralık: '12', aralik: '12',
};

/**
 * A Turkish date in any of the three forms these sites use, as `YYYY-MM-DD`.
 *
 * Returns null rather than today when it cannot tell. A publication date is
 * evidence - it decides which deadline a firm is looking at - so defaulting it
 * to the day we happened to crawl would quietly manufacture that evidence.
 */
export function parseTurkishDate(input: string): string | null {
  const text = decodeEntities(input).replace(/\s+/g, ' ').trim();

  // 09.09.2026 or 09/09/2026
  const numeric = /\b(\d{1,2})[./](\d{1,2})[./](\d{4})\b/.exec(text);
  if (numeric) {
    const [, d, m, y] = numeric;
    return `${y}-${m!.padStart(2, '0')}-${d!.padStart(2, '0')}`;
  }

  // 09 Eylül 2026
  const named = /\b(\d{1,2})\s+([A-Za-zÇĞİÖŞÜçğıöşü]+)\s+(\d{4})\b/.exec(text);
  if (named) {
    const month = MONTHS_TR[named[2]!.toLocaleLowerCase('tr')];
    if (month) return `${named[3]}-${month}-${named[1]!.padStart(2, '0')}`;
  }

  return null;
}

/** A day, a month name and a year sitting in three separate elements. */
export function dateFromParts(day: string, monthName: string, year: string): string | null {
  const month = MONTHS_TR[decodeEntities(monthName).trim().toLocaleLowerCase('tr')];
  if (!month) return null;
  const d = day.trim().padStart(2, '0');
  if (!/^\d{2}$/.test(d) || !/^\d{4}$/.test(year.trim())) return null;
  return `${year.trim()}-${month}-${d}`;
}

/**
 * A Turkish institution's own reference: `2026/1491`, `2026/58`, `2023-2135`.
 *
 * Anchored to a four-digit year so it cannot match a page number or an article
 * reference, and it takes the *last* match in a title rather than the first:
 * KVKK decision titles routinely quote an older decision before naming
 * themselves, and taking the first would file every new decision under the one
 * it amends.
 */
export function officialRefIn(text: string): string | null {
  const matches = [...decodeEntities(text).matchAll(/\b(20\d{2})[/-](\d{1,5})\b/g)];
  const last = matches.at(-1);
  return last ? `${last[1]}/${last[2]}` : null;
}

/**
 * HTML to text, without breaking words the institution split.
 *
 * The Court's editor emits formatting as adjacent inline spans, and it splits
 * words across them: "ileri sürülerek" arrives as
 * `<span>sür</span><span>ül</span><span>erek</span>`. Replacing every tag with a
 * space - the usual shortcut, and the first version of this - produces
 * "ileri sür ül erek".
 *
 * That is not cosmetic here. Every claim in a summary is verified by finding its
 * quote verbatim in this text. The model quotes the sentence as a reader sees
 * it, "ileri sürülerek", which does not appear in "sür ül erek" - so correct
 * summaries fail verification, and the failures look like the model's fault.
 *
 * So inline tags vanish without a trace, and only block-level tags become
 * line breaks.
 */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|tr|h[1-6]|table|ul|ol)>/gi, '\n')
      .replace(/<(?:p|div|li|tr|h[1-6]|table|ul|ol)\b[^>]*>/gi, '')
      // Inline tags: removed outright. This is the line that keeps words whole.
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter((line, i, lines) => line !== '' || (i > 0 && lines[i - 1] !== ''))
    .join('\n')
    .trim();
}
