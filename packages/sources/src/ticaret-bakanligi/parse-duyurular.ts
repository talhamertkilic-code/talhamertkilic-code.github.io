import {
  absoluteUrl,
  isPdfUrl,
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
