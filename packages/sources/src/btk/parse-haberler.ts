import {
  absoluteUrl,
  isPdfUrl,
  parseTurkishDate,
  plainText,
  type AnnouncementItem,
} from '../announcement.js';

/**
 * BTK's news list.
 *
 * The thinnest of the four in signal, and included deliberately anyway. Most of
 * what BTK posts here is institutional - a new president took office, a summit
 * concluded - and the classifier drops those as concerning nobody. But the
 * regulator of every telecoms operator in the country also announces its
 * regulatory moves on this page, and the cost of watching it is close to zero:
 * items are deduplicated by URL before any request, and a summary is paid for
 * once, globally, the first time any firm needs it.
 *
 * A source that produces two relevant items a year is still worth watching when
 * the alternative is a firm learning about them from their client.
 *
 * Matching is on the link's own path plus the heading inside it. The page is
 * built with utility classes - `group flex w-full flex-1 flex-col overflow-hidden
 * border-none…` - which are generated from the design and change whenever the
 * layout is touched. `/haberler/` is the institution's own URL scheme and does
 * not.
 */

const CARD_RE =
  /<a\b[^>]*href="((?:https?:\/\/[^"]*)?\/(?:tr\/)?haberler\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
const TITLE_RE = /<h3\b[^>]*>([\s\S]*?)<\/h3>/i;
const DATE_RE =
  /<span\b[^>]*>\s*(\d{1,2}\s+[A-Za-zÇĞİÖŞÜçğıöşü]+\s+\d{4})\s*<\/span>/i;

export function parseBtkHaberler(html: string, baseUrl: string): AnnouncementItem[] {
  const items: AnnouncementItem[] = [];
  const seen = new Set<string>();

  CARD_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CARD_RE.exec(html)) !== null) {
    const inner = match[2] ?? '';

    // A card, not a "read more" link. The same href appears twice on each item -
    // once wrapping the whole card and once on the bare link beneath it - and
    // only the card carries the heading.
    const title = plainText(TITLE_RE.exec(inner)?.[1] ?? '');
    if (!title) continue;

    const url = absoluteUrl(match[1] ?? '', baseUrl);
    if (seen.has(url)) continue;
    seen.add(url);

    items.push({
      title,
      url,
      publishedAt: parseTurkishDate(DATE_RE.exec(inner)?.[1] ?? ''),
      officialRef: null,
      unitTr: null,
      isPdf: isPdfUrl(url),
    });
  }

  return items;
}

export function looksLikeBtkHaberler(html: string): boolean {
  return /\/haberler\//i.test(html) && /<h3\b/i.test(html);
}
