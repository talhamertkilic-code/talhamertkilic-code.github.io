import * as cheerio from 'cheerio';

/**
 * Parser for the Official Gazette's daily index (`/fihrist?tarih=YYYY-MM-DD`).
 *
 * This is the system's most important source and, happily, its most structured
 * one: the whole gazette is reachable in one request, so we take a single page a
 * day rather than crawling anything.
 *
 * The markup is a flat sequence rather than a tree - section headings, type
 * headings and items are siblings under one container - so the parser walks in
 * document order carrying the current section and type. Nesting is implied by
 * position, not by the DOM.
 */

/** Top-level parts of an issue. */
export type GazetteSection =
  | 'yasama'      // legislation passed by parliament
  | 'yurutme'     // executive and administration: the bulk of what concerns us
  | 'yargi'       // judicial decisions
  | 'ilan'        // tenders and sundry notices
  | 'bilinmeyen';

export interface FihristItem {
  /** Absolute URL of the individual item. */
  url: string;
  title: string;
  section: GazetteSection;
  /** The heading above the item: YÖNETMELİK, TEBLİĞ, KURUL KARARLARI, ... */
  docType: string | null;
  /** PDF items need a different extractor from HTML ones. */
  isPdf: boolean;
  /**
   * True when the item is almost certainly of no interest to any client.
   *
   * Set from structure alone, before any model is called. The İLÂN section -
   * tender notices, sundry announcements - is most of a typical issue by volume
   * and concerns nobody we serve, so dropping it here is the single largest
   * saving in the pipeline and costs nothing to compute.
   */
  likelyIrrelevant: boolean;
}

export interface Fihrist {
  /** ISO date of the issue. */
  date: string;
  /** Official issue number, e.g. 33360. Null if the heading could not be read. */
  issueNumber: number | null;
  /** Full-issue PDF: the natural plan B when individual items fail. */
  pdfUrl: string | null;
  /** Previous / next issue links, used to backfill and to detect missed days. */
  previousDate: string | null;
  nextDate: string | null;
  items: FihristItem[];
}

const BASE = 'https://www.resmigazete.gov.tr';

/**
 * Section headings, matched loosely: the İ/I pair and the circumflex in "İLÂN"
 * are exactly the characters that get typed inconsistently, so we normalise
 * rather than compare literals.
 */
function classifySection(heading: string): GazetteSection {
  const h = normalise(heading);
  if (h.includes('yasama')) return 'yasama';
  if (h.includes('yurutme')) return 'yurutme';
  if (h.includes('yargi')) return 'yargi';
  if (h.includes('ilan')) return 'ilan';
  return 'bilinmeyen';
}

/** Lowercase, strip Turkish diacritics, collapse whitespace. */
export function normalise(text: string): string {
  return text
    .replace(/İ/g, 'I')
    .replace(/ı/g, 'i')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Item titles arrive prefixed with en-dashes: "–– Ödeme Hizmetleri ...". */
function cleanTitle(raw: string): string {
  return raw.replace(/^[\s–—–—-]+/, '').replace(/\s+/g, ' ').trim();
}

function absolute(href: string): string {
  if (href.startsWith('http://') || href.startsWith('https://')) return href;
  return `${BASE}/${href.replace(/^\/+/, '')}`;
}

/**
 * Reads the issue heading, e.g.
 * "04 Eylül 2026 Tarihli ve 33360 Sayılı Resmî Gazete".
 */
function parseIssueNumber(text: string): number | null {
  const match = /ve\s+(\d{4,6})\s+Say/i.exec(text);
  return match?.[1] ? Number(match[1]) : null;
}

export function parseFihrist(html: string, requestedDate: string): Fihrist {
  const $ = cheerio.load(html);

  const heading = $('.preview-title').text();
  const pdfHref = $('.preview-title a[href$=".pdf"]').attr('href') ?? null;

  const navDates = $('#oncekiSonraki a')
    .map((_, el) => /tarih=(\d{4}-\d{2}-\d{2})/.exec($(el).attr('href') ?? '')?.[1] ?? null)
    .get()
    .filter((d): d is string => d !== null);

  const items: FihristItem[] = [];
  let section: GazetteSection = 'bilinmeyen';
  let docType: string | null = null;

  // Walk in document order: headings apply to everything that follows them until
  // the next heading of the same kind.
  $('#html-content')
    .children()
    .each((_, el) => {
      const node = $(el);
      const className = node.attr('class') ?? '';
      const text = node.text().trim();

      if (className.includes('html-title')) {
        section = classifySection(text);
        // A new section resets the type; otherwise the last type of the previous
        // section would leak onto the first item of the next one.
        docType = null;
        return;
      }

      if (className.includes('html-subtitle')) {
        docType = text.replace(/\s+/g, ' ').trim() || null;
        return;
      }

      if (className.includes('fihrist-item')) {
        const anchor = node.find('a[href]').first();
        const href = anchor.attr('href');
        if (!href) return;

        const url = absolute(href);
        items.push({
          url,
          title: cleanTitle(anchor.text()),
          section,
          docType,
          isPdf: url.toLowerCase().endsWith('.pdf'),
          likelyIrrelevant: section === 'ilan',
        });
      }
    });

  return {
    date: requestedDate,
    issueNumber: parseIssueNumber(heading),
    pdfUrl: pdfHref ? absolute(pdfHref) : null,
    previousDate: navDates[0] ?? null,
    nextDate: navDates[1] ?? null,
    items,
  };
}

/**
 * Did we actually reach the gazette index, or something pretending to be it?
 *
 * HTTP 200 is not evidence that a page is the page we asked for. A WAF
 * interstitial, a maintenance notice and a login wall all return 200, and all of
 * them parse to an empty `Fihrist`. Without this check the crawler records a
 * successful pass over an empty gazette and keeps requesting at full rate
 * against a host that has already decided to block it - which is precisely how a
 * crawler earns a permanent ban.
 *
 * The issue heading is the discriminator: a genuine page carries it even on a
 * day that indexes nothing, and no challenge page carries it. Items alone would
 * be a worse test, because a quiet issue would then trip the circuit breaker.
 */
export function looksLikeFihrist(fihrist: Fihrist): boolean {
  return fihrist.issueNumber !== null || fihrist.items.length > 0;
}

/**
 * Items worth sending downstream.
 *
 * Structural filtering only. The classifier still decides audience and topic;
 * this just avoids paying a model to read tender notices.
 */
export function relevantItems(fihrist: Fihrist): FihristItem[] {
  return fihrist.items.filter((item) => !item.likelyIrrelevant);
}
