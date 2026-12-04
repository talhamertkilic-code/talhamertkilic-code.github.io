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
}

/* ------------------------------------------------------------------ *
 * Shared text handling
 * ------------------------------------------------------------------ */

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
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
    .replace(/&([a-z]+);/gi, (whole, name: string) => ENTITIES[name.toLowerCase()] ?? whole);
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
