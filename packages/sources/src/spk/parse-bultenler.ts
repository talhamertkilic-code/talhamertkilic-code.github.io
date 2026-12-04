import {
  absoluteUrl,
  isPdfUrl,
  parseTurkishDate,
  plainText,
  type AnnouncementItem,
} from '../announcement.js';

/**
 * The SPK Bulletin list.
 *
 * The most valuable of the three and the least like the others. SPK does not
 * publish decisions one at a time: the Board meets, and everything it decided
 * appears together in a numbered bulletin - `2026/58` - as a single PDF. So one
 * item here is not one decision, it is a week of them, and the summary a lawyer
 * gets has to say so.
 *
 * That also makes the reference trivially reliable. `Bülten No : 2026/58` is
 * printed as a field rather than buried in a sentence, and the file is named
 * after it, so there is no guessing and no chance of picking up a number that
 * belongs to some other document.
 */

const ITEM_RE =
  /<a\s+href="([^"]+)"\s+class="link"[\s\S]*?class="liste-baslik">([\s\S]*?)<\/div>[\s\S]*?class="liste-icerik[^"]*">([\s\S]*?)<\/div>/gi;

const BULLETIN_NO_RE = /B[üu]lten\s*No\s*:?\s*(20\d{2})\s*[/-]\s*(\d{1,4})/i;

export function parseSpkBultenler(html: string, baseUrl: string): AnnouncementItem[] {
  const items: AnnouncementItem[] = [];
  const seen = new Set<string>();

  ITEM_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ITEM_RE.exec(html)) !== null) {
    const label = plainText(match[2] ?? '');
    const dateText = plainText(match[3] ?? '');

    const no = BULLETIN_NO_RE.exec(label);
    // Only bulletins. The same markup carries the strategic plan and a handful
    // of other PDFs on this page, and a strategic plan summarised as a weekly
    // board bulletin is worse than no summary at all.
    if (!no) continue;

    const url = absoluteUrl(match[1] ?? '', baseUrl);
    if (seen.has(url)) continue;
    seen.add(url);

    const ref = `${no[1]}/${no[2]}`;
    items.push({
      // Named rather than copied: "Bülten No : 2026/58" is a field label, and a
      // lawyer scanning an inbox needs a line that says what arrived.
      title: `SPK Bülteni ${ref}`,
      url,
      publishedAt: parseTurkishDate(dateText),
      officialRef: ref,
      unitTr: null,
      isPdf: isPdfUrl(url),
    });
  }

  return items;
}

export function looksLikeSpkBultenler(html: string): boolean {
  return /class="liste-baslik"/i.test(html) && /B[üu]lten\s*No/i.test(html);
}
