import {
  absoluteUrl,
  dateFromParts,
  isPdfUrl,
  officialRefIn,
  plainText,
  type AnnouncementItem,
} from '../announcement.js';

/**
 * SGK's announcement list.
 *
 * The most generously marked-up of the lists we read: the date arrives already
 * split into day, month name and year, and the issuing directorate is printed
 * under the title. That last one is worth keeping - "EMEKLİLİK HİZMETLERİ GENEL
 * MÜDÜRLÜĞÜ" versus "SİGORTA PRİMLERİ GENEL MÜDÜRLÜĞÜ" tells a labour lawyer
 * whether an announcement is about pensions or about employer premiums before
 * they read a word of it.
 *
 * Announcements here carry no decision number of their own; the number in the
 * title, when there is one, is the law being applied ("7594 Sayılı Kanun").
 * That is not this document's reference, so it is not recorded as one.
 */

const CARD_RE =
  /<a\s+href="([^"]+)"\s+class="announcement-card[^"]*"([\s\S]*?)<\/a>/gi;

const DAY_RE = /class="date-day[^"]*">\s*([^<]+?)\s*</i;
const MONTH_RE = /class="date-month[^"]*">\s*([^<]+?)\s*</i;
const YEAR_RE = /class="date-year[^"]*">\s*([^<]+?)\s*</i;
const TITLE_RE = /class="announcement-title[^"]*">([\s\S]*?)<\/div>/i;
const UNIT_RE = /class="announcement-link[^"]*">([\s\S]*?)<\/div>/i;

export function parseSgkDuyurular(html: string, baseUrl: string): AnnouncementItem[] {
  const items: AnnouncementItem[] = [];
  const seen = new Set<string>();

  CARD_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CARD_RE.exec(html)) !== null) {
    const body = match[2] ?? '';
    const title = plainText(TITLE_RE.exec(body)?.[1] ?? '');
    if (!title) continue;

    const url = absoluteUrl(match[1] ?? '', baseUrl);
    if (seen.has(url)) continue;
    seen.add(url);

    const day = DAY_RE.exec(body)?.[1];
    const month = MONTH_RE.exec(body)?.[1];
    const year = YEAR_RE.exec(body)?.[1];

    const unit = plainText(UNIT_RE.exec(body)?.[1] ?? '');

    items.push({
      title,
      url,
      publishedAt: day && month && year ? dateFromParts(day, month, year) : null,
      // A law number in the subject is the instrument being applied, not this
      // announcement's own reference. Recording it as one would put a lawyer's
      // citation on a document that never carried it.
      officialRef: null,
      unitTr: unit || null,
      isPdf: isPdfUrl(url),
    });
  }

  return items;
}

export function looksLikeSgkDuyurular(html: string): boolean {
  // The institution prints its own empty-state message, which is proof we
  // reached the list even on a day with nothing on it.
  return (
    /class="announcement-card/i.test(html) ||
    /uygun herhangi bir duyuru bulunmamaktad/i.test(html)
  );
}

/** Re-exported so the SGK adapter can name the law it applies, when asked. */
export { officialRefIn };
