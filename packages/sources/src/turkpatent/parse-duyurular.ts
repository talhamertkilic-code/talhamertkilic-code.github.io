import {
  absoluteUrl,
  isPdfUrl,
  parseTurkishDate,
  plainText,
  type AnnouncementItem,
} from '../announcement.js';

/**
 * TÜRKPATENT's announcement list.
 *
 * Worth having for the deadlines: fee schedules, filing-system outages and
 * procedural changes all land here, and every one of them is a date a trademark
 * or patent attorney has to work around.
 *
 * This is also the source that corrected a wrong assumption. Its homepage is a
 * JavaScript shell, which had it filed as needing a headless browser; the
 * announcement list is server-rendered React and arrives as plain HTML. A
 * homepage tells you nothing about the page you actually want to read.
 *
 * Matching is on the row tag plus the link's own path, never on the class
 * names. The table is Material-UI and its rows carry generated classes -
 * `jss14` today, `jss27` after the next build - so a parser keyed to those would
 * pass its fixture test for ever and stop working on the live site the day they
 * redeploy, silently, which is the worst shape a failure can take here.
 */

const ROW_RE = /<tr\b[^>]*class="[^"]*MuiTableRow-root[^"]*"[^>]*>([\s\S]*?)<\/tr>/gi;
const LINK_RE = /<a\b[^>]*href="(\/duyurular\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i;
/** The date sits alone in a nowrap div in the last cell. */
const DATE_RE = /white-space:\s*nowrap[^>]*>\s*([^<]{6,40}?)\s*</i;

export function parseTurkpatentDuyurular(html: string, baseUrl: string): AnnouncementItem[] {
  const items: AnnouncementItem[] = [];
  const seen = new Set<string>();

  ROW_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ROW_RE.exec(html)) !== null) {
    const row = match[1] ?? '';

    const link = LINK_RE.exec(row);
    if (!link) continue;

    const title = plainText(link[2] ?? '');
    if (!title) continue;

    const url = absoluteUrl(link[1] ?? '', baseUrl);
    if (seen.has(url)) continue;
    seen.add(url);

    const dateText = DATE_RE.exec(row)?.[1] ?? '';

    items.push({
      title,
      url,
      publishedAt: parseTurkishDate(dateText),
      officialRef: null,
      unitTr: null,
      isPdf: isPdfUrl(url),
    });
  }

  return items;
}

export function looksLikeTurkpatentDuyurular(html: string): boolean {
  // The table shell proves we reached the list; an empty body is a quiet month.
  return /MuiTableBody-root/i.test(html) && /\/duyurular\//i.test(html);
}
