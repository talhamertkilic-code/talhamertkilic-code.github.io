import {
  absoluteUrl,
  isPdfUrl,
  officialRefIn,
  parseTurkishDate,
  plainText,
  type AnnouncementItem,
} from '../announcement.js';

/**
 * KVKK's decision lists.
 *
 * Two pages with identical markup and different weight. `İlke Kararları` are
 * the Board's general rulings - they bind every data controller in the country
 * and are the reason a firm subscribes to this source at all. `Kurul Kararları`
 * are the individual ones, which matter when a client's own situation matches.
 *
 * The institution puts everything in the `<h2>`: the subject, the date and the
 * decision number all run together in one Turkish sentence -
 *
 *   "…Hakkında Kişisel Verileri Koruma Kurulunun 22.07.2026 Tarihli ve
 *    2026/1491 Sayılı Kararı"
 *
 * - so the title is also the metadata, and both come out of the same string.
 *
 * Links point either at the institution's own page or straight at the Gazette's
 * PDF, because a decision that was published in the Resmî Gazete is hosted
 * there. Both are kept as they are: rewriting a Gazette link to a KVKK one
 * would send the lawyer to a page the institution did not publish.
 */

const ITEM_RE =
  /<div\s+class="members__item[^"]*"[\s\S]*?<h2>([\s\S]*?)<\/h2>\s*<a\s+href="([^"]+)"/gi;

export function parseKvkkKararlar(html: string, baseUrl: string): AnnouncementItem[] {
  const items: AnnouncementItem[] = [];
  const seen = new Set<string>();

  ITEM_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ITEM_RE.exec(html)) !== null) {
    const title = plainText(match[1] ?? '');
    if (!title) continue;

    const url = absoluteUrl(match[2] ?? '', baseUrl);
    // The same decision appears on both the summary and the full list at this
    // institution, and the page repeats its own featured item at the top.
    if (seen.has(url)) continue;
    seen.add(url);

    items.push({
      title,
      url,
      publishedAt: parseTurkishDate(title),
      officialRef: officialRefIn(title),
      unitTr: null,
      isPdf: isPdfUrl(url),
    });
  }

  return items;
}

/**
 * Did we reach the decisions page, or something else wearing a 200?
 *
 * The gate is the section wrapper rather than the item count. An empty list is a
 * quiet quarter - the Board does not rule every week - and treating that as a
 * parse failure would trip the circuit breaker and stop the source for a day
 * over an institution simply having nothing to say.
 */
export function looksLikeKvkkKararlar(html: string): boolean {
  return /class="board-decision-search"/i.test(html) || /class="members__item/i.test(html);
}
