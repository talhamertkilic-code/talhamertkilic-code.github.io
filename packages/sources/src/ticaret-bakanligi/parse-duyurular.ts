import {
  absoluteUrl,
  decodeEntities,
  isPdfUrl,
  parseTurkishDate,
  plainText,
  type AnnouncementItem,
} from '../announcement.js';

/**
 * Ticaret Bakanlığı's announcement list.
 *
 * The highest-traffic of the four in practice: customs system outages, changes
 * to the list of countries issuing electronic movement certificates, free trade
 * agreement consultations. These are the announcements that stop an export
 * shipment the same afternoon they appear.
 *
 * The list prints no dates at all - title and link only, inside
 * `ul.dizin-content`. That is left as it is rather than papered over: the
 * detail page carries the date, and a list parser that invented one would put a
 * fabricated publication date on a document a lawyer may cite. `publishedAt` is
 * nullable precisely so this case does not have to lie.
 */

const LIST_RE = /<ul\s+class="dizin-content">([\s\S]*?)<\/ul>/i;
const ITEM_RE = /<li>\s*<a\s+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>\s*<\/li>/gi;
const TITLE_RE = /<h5>([\s\S]*?)<\/h5>/i;

export function parseTicaretDuyurular(html: string, baseUrl: string): AnnouncementItem[] {
  const list = LIST_RE.exec(html)?.[1];
  if (!list) return [];

  const items: AnnouncementItem[] = [];
  const seen = new Set<string>();

  ITEM_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ITEM_RE.exec(list)) !== null) {
    const inner = match[2] ?? '';
    // The heading, not the whole anchor: the anchor also wraps an <img> whose
    // alt text repeats the title, and joining both gives every announcement a
    // doubled name.
    const title = plainText(TITLE_RE.exec(inner)?.[1] ?? '');
    if (!title) continue;

    const url = absoluteUrl(match[1] ?? '', baseUrl);
    if (seen.has(url)) continue;
    seen.add(url);

    items.push({
      title,
      url,
      // Not on this page. The detail page has it; inventing one here would put a
      // date we made up next to a document a lawyer may rely on.
      publishedAt: null,
      officialRef: null,
      unitTr: null,
      isPdf: isPdfUrl(url),
    });
  }

  return items;
}

export function looksLikeTicaretDuyurular(html: string): boolean {
  return /class="dizin-content"/i.test(html);
}

/**
 * The date printed under an announcement's own heading.
 *
 * The list has none, so until now every Ticaret Bakanlığı document was stored
 * undated - which leaves the compliance calendar unable to tell a date the
 * announcement sets from one it recounts, and the freshness horizon unable to
 * tell last week from last year. The detail page does print it, in the header
 * block above the text:
 *
 *   <div class="__header"><h2>TAREKS Planlı Kesinti</h2><p></p>
 *     <span>01 Temmuz 2026</span></div>
 *
 * Only that span is read. A date anywhere else on the page belongs to the
 * announcement's own sentences - "18-19 Temmuz 2026 tarihlerinde sistem hizmet
 * vermeyecek" - and is not when the institution published it; putting one there
 * would be inventing a publication date, which the list parser refuses to do
 * for the same reason.
 */
const HEADER_OPEN = /<div[^>]*class="[^"]*__header[^"]*"[^>]*>/i;
const CONTENT_OPEN = /<div[^>]*class="[^"]*__content[^"]*"[^>]*>/i;
const HEADER_DATE = /<span[^>]*>\s*(\d{1,2}\s+[A-Za-zÇĞİÖŞÜçğıöşü]+\s+\d{4})\s*<\/span>/i;

export function ticaretDuyuruPublishedAt(html: string): string | null {
  const open = HEADER_OPEN.exec(html);
  if (!open) return null;
  // To the start of the text, not to the header's first closing tag: an item
  // with a picture has a `<div class="poster">` between the heading and the
  // date, and stopping at that div's `</div>` walks past the date. Measured on
  // tagm.ticaret.gov.tr, where the directorates post the ministry's news.
  const after = html.slice(open.index + open[0].length);
  // Decoded before the month is matched, not after. The page writes "12
  // Eyl&#252;l 2026" - the four months with a Turkish letter in them (Şubat,
  // Ağustos, Eylül, Aralık) arrive as entities, and a pattern that expects
  // letters skips exactly those four. Measured 2026-09-20; the two recorded
  // pages happened to fall in Haziran and Temmuz, which have none.
  const header = decodeEntities(after.slice(0, CONTENT_OPEN.exec(after)?.index ?? 2000));
  const printed = HEADER_DATE.exec(header)?.[1];
  return printed ? parseTurkishDate(printed) : null;
}
