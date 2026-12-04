import {
  absoluteUrl,
  dateFromParts,
  isPdfUrl,
  plainText,
  type AnnouncementItem,
} from '../announcement.js';

/**
 * KOSGEB's announcement list.
 *
 * The institution that decides what support a small business can apply for, and
 * on what terms. A firm advising SMEs needs the terms the week they change, not
 * the month a client happens to ask.
 *
 * Markup is a date column beside a content column, with the day printed loose in
 * the date div and the month and year in a span beneath it:
 *
 *   <div class="… tarih">27 <div class="Ok"></div><span>Ağustos 2026</span></div>
 *   <div class="… icerik"><h5 class="title"><a href="…">Başlık</a></h5></div>
 *
 * The day is read as the first number in that div rather than by position,
 * because the bare "27" sits directly in the element with no wrapper of its own
 * and any position-based rule would break the first time they add one.
 */

const ITEM_RE = /<div\s+class="duyuru-item"[^>]*>([\s\S]*?)(?=<div\s+class="duyuru-item"|<div\s+class="cizgi"|$)/gi;

const DAY_RE = /class="[^"]*\btarih\b[^"]*"[^>]*>\s*(\d{1,2})\b/i;
const MONTH_YEAR_RE = /class="[^"]*\btarih\b[^"]*"[\s\S]{0,300}?<span>\s*([^<]+?)\s*<\/span>/i;
const LINK_RE = /<h5\s+class="title">\s*<a\s+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i;

export function parseKosgebDuyurular(html: string, baseUrl: string): AnnouncementItem[] {
  const items: AnnouncementItem[] = [];
  const seen = new Set<string>();

  ITEM_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ITEM_RE.exec(html)) !== null) {
    const block = match[1] ?? '';

    const link = LINK_RE.exec(block);
    if (!link) continue;

    const title = plainText(link[2] ?? '');
    if (!title) continue;

    const url = absoluteUrl(link[1] ?? '', baseUrl);
    if (seen.has(url)) continue;
    seen.add(url);

    const day = DAY_RE.exec(block)?.[1];
    const monthYear = MONTH_YEAR_RE.exec(block)?.[1]?.split(/\s+/) ?? [];

    items.push({
      title,
      url,
      publishedAt:
        day && monthYear.length === 2
          ? dateFromParts(day, monthYear[0]!, monthYear[1]!)
          : null,
      // KOSGEB announcements carry no reference number of their own.
      officialRef: null,
      unitTr: null,
      isPdf: isPdfUrl(url),
    });
  }

  return items;
}

export function looksLikeKosgebDuyurular(html: string): boolean {
  return /class="duyuru-item"/i.test(html) || /<div class="duyuru">/i.test(html);
}
