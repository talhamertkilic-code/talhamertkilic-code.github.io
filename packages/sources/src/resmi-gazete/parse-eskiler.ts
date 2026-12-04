import * as cheerio from 'cheerio';
import {
  classifySection,
  cleanTitle,
  normalise,
  type Fihrist,
  type FihristItem,
  type GazetteSection,
  type GazetteSupplement,
} from './parse-fihrist.js';

/**
 * Plan B for the Official Gazette: the classic daily index,
 * `eskiler/YYYY/MM/YYYYMMDD.htm`.
 *
 * Measured 2026-09-14. Beside the newer `/fihrist`, the Gazette still serves the
 * FrontPage-era page it has published every day for two decades: a static file,
 * Windows-1254, one request. It links the very same item pages -
 * `20260904-1.htm`, `20251231-29.pdf` - in the same order, and each
 * supplementary issue has a classic index of its own (`20251231M3.htm`, items
 * `20251231M3-1.pdf`). So a pass that reads it stores the same documents under
 * the same URLs, and deduplication cannot tell which route brought them.
 * Against plan A's parser on the same recorded issues: 7 of 7 and 34 of 34
 * items, the six supplements of 31 December 2025, and the 28 items of the third.
 *
 * It is the same host, so it is no help when the Gazette is down or refusing us,
 * and the pass does not try it then - going round a refusal by another path is
 * evasion. What it covers is likelier: `/fihrist`, a dynamic page, being
 * redesigned or failing on its own while the static archive keeps serving
 * (`fihrist-yeniden-tasarim.html` is the recorded redesign).
 */

const ORIGIN = 'https://www.resmigazete.gov.tr';

/** The classic index of a day's issue, or of one of its supplements. */
export function classicIndexUrl(date: string, supplement?: number): string {
  const [y, m, d] = date.split('-');
  return `${ORIGIN}/eskiler/${y}/${m}/${y}${m}${d}${supplement ? `M${supplement}` : ''}.htm`;
}

const CLASSIC_INDEX_RE = /\/eskiler\/\d{4}\/\d{2}\/(\d{4})(\d{2})(\d{2})(?:M\d{1,2})?\.htm$/i;

/** The issue date a classic index is for, or null when the URL is not one. */
export function classicIndexDate(url: string): string | null {
  const m = CLASSIC_INDEX_RE.exec(url);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

export function isClassicIndexUrl(url: string): boolean {
  return classicIndexDate(url) !== null;
}

/** An item page, `20251231-29.pdf`, or a supplement's, `20251231M3-1.pdf`. */
const ITEM_RE = /(?:^|\/)((\d{4})(\d{2})\d{2}(?:M\d{1,2})?-\d+\.(?:htm|pdf))$/i;
/** The whole issue as one PDF, `20251231.pdf` or `20251231M3.pdf`. */
const ISSUE_PDF_RE = /(?:^|\/)((\d{4})(\d{2})\d{2}(?:M\d{1,2})?\.pdf)$/i;
const SUPPLEMENT_RE = /\/eskiler\/\d{4}\/\d{2}\/\d{8}M(\d{1,2})\.htm$/i;

function onEskiler(file: string, year: string, month: string): string {
  return `${ORIGIN}/eskiler/${year}/${month}/${file}`;
}

/**
 * Notices are linked through a frameset, `main.aspx?home=…&main=<page>`; the
 * page itself is the one plan A links directly, so it is the URL kept.
 */
function noticePage(href: string): string | null {
  const main = /[?&]main=([^&]+)/i.exec(href)?.[1];
  if (!main) return null;
  const page = decodeURIComponent(main);
  return /\/ilanlar\/eskiilanlar\//i.test(page) ? page.replace(/^http:\/\//i, 'https://') : null;
}

/**
 * "14 Eylül 2026 Tarihli ve 33370 Sayılı Resmî Gazete", and on a supplement
 * "31 Aralık 2025 Tarihli ve 33124 Sayılı Resmî Gazete - 3. Mükerrer".
 */
function issueNumberOf(text: string): number | null {
  const match = /Tarihli\s+ve\s+(\d{4,6})\s+Say/i.exec(text);
  return match?.[1] ? Number(match[1]) : null;
}

/**
 * The page is a flat run of paragraphs, as `/fihrist` is: a section heading
 * ("YÜRÜTME VE İDARE BÖLÜMÜ"), a type heading ("YÖNETMELİKLER"), then the items
 * under it. Walked in document order, carrying the current section and type.
 */
export function parseClassicIndex(html: string, requestedDate: string): Fihrist {
  const $ = cheerio.load(html);

  const items: FihristItem[] = [];
  const supplements: GazetteSupplement[] = [];
  const seen = new Set<string>();
  let section: GazetteSection = 'bilinmeyen';
  let docType: string | null = null;

  $('p').each((_, el) => {
    const node = $(el);
    const anchors = node.find('a[href]');

    if (anchors.length === 0) {
      const text = node.text().replace(/\s+/g, ' ').trim();
      if (!text || !/\p{L}/u.test(text)) return;
      if (normalise(text).includes('bolumu')) {
        section = classifySection(text);
        // As in plan A: a new section must not inherit the last type of the one
        // before it.
        docType = null;
        return;
      }
      // Type headings are the capitalised lines between the items. Anything
      // else without a link is prose - the masthead, the app notice.
      if (text === text.toLocaleUpperCase('tr-TR') && text.length <= 80) docType = text;
      return;
    }

    anchors.each((_, a) => {
      const anchor = $(a);
      const href = anchor.attr('href') ?? '';

      const supplement = SUPPLEMENT_RE.exec(href);
      if (supplement) {
        const number = Number(supplement[1]);
        if (!supplements.some((s) => s.number === number)) {
          supplements.push({
            number,
            url: href.replace(/^http:\/\//i, 'https://'),
            title: anchor.text().replace(/\s+/g, ' ').trim(),
          });
        }
        return;
      }

      const notice = noticePage(href);
      const item = ITEM_RE.exec(href);
      const url = notice ?? (item ? onEskiler(item[1]!, item[2]!, item[3]!) : null);
      if (!url || seen.has(url)) return;
      seen.add(url);

      items.push({
        url,
        title: cleanTitle(anchor.text()),
        section: notice ? 'ilan' : section,
        docType: notice ? null : docType,
        isPdf: url.toLowerCase().endsWith('.pdf'),
        likelyIrrelevant: notice !== null || section === 'ilan',
      });
    });
  });

  const issuePdf = $('a[href]')
    .toArray()
    .map((a) => ISSUE_PDF_RE.exec($(a).attr('href') ?? ''))
    .find((m): m is RegExpExecArray => m !== null);

  return {
    date: requestedDate,
    issueNumber: issueNumberOf($('body').text()),
    pdfUrl: issuePdf ? onEskiler(issuePdf[1]!, issuePdf[2]!, issuePdf[3]!) : null,
    // The classic page links no neighbouring issues. Plan A's links serve
    // backfill; a pass running on plan B reads the issue it was asked for.
    previousDate: null,
    nextDate: null,
    items,
    supplements,
  };
}

/**
 * The masthead is the proof, as it is for plan A: a genuine index carries it
 * even on a day with nothing in it, and a challenge or maintenance page does not.
 */
export function looksLikeClassicIndex(index: Fihrist): boolean {
  return index.issueNumber !== null || index.items.length > 0;
}
