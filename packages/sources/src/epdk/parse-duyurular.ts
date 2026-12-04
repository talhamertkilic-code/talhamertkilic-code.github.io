import {
  absoluteUrl,
  isPdfUrl,
  parseTurkishDate,
  plainText,
  type AnnouncementItem,
} from '../announcement.js';

/**
 * EPDK's announcement list.
 *
 * The list the energy regulator publishes its operative notices on: gas import
 * capacity calls, compulsory petroleum stock decisions, distribution company
 * obligations, hydro plant site notices. Measured 2026-09-13, it is plain
 * server-rendered HTML - two things only made it look otherwise:
 *
 *   - The links use single quotes, `href='/Detay/Icerik/4-16449/…'`, which a
 *     double-quote pattern walks straight past. The first measurement reported
 *     "0 item links" on a page with thirteen.
 *   - The page loads Google reCAPTCHA. It guards the keyword search
 *     (`/Detay/NewsSearch`, which posts a token) and nothing else: the default
 *     list is in the HTML the server sends. Reading that list goes around
 *     nothing. The search, and the token-free search endpoint beside it, are
 *     not used - calling an unguarded twin of a guarded endpoint to get the
 *     same answer would be exactly what the guard is there to stop.
 *
 * The detail pages are server-rendered too, and the article extractor reads
 * them from their content container.
 */

const ROW_RE =
  /<tr\s+class="text-liste"\s*>\s*<th[^>]*>\s*([^<]+?)\s*<\/th>\s*<td>\s*<a\s+href=(["'])([^"']+)\2[^>]*>([\s\S]*?)<\/a>/gi;

export function parseEpdkDuyurular(html: string, baseUrl: string): AnnouncementItem[] {
  const items: AnnouncementItem[] = [];
  const seen = new Set<string>();

  ROW_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ROW_RE.exec(html)) !== null) {
    const title = plainText(match[4] ?? '');
    if (!title) continue;

    const url = absoluteUrl(match[3] ?? '', baseUrl);
    if (seen.has(url)) continue;
    seen.add(url);

    items.push({
      title,
      url,
      publishedAt: parseTurkishDate(match[1] ?? ''),
      officialRef: null,
      unitTr: null,
      isPdf: isPdfUrl(url),
    });
  }

  return items;
}

/**
 * The announcement table itself, empty or not. An empty table is a quiet
 * fortnight; a missing one is not the page we asked for.
 */
export function looksLikeEpdkDuyurular(html: string): boolean {
  return /id="AnnouncementList"/i.test(html);
}
