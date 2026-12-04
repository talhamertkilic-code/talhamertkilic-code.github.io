import {
  absoluteUrl,
  parseTurkishDate,
  plainText,
  type AnnouncementItem,
} from '../announcement.js';

/**
 * TCMB's press announcements, read from the rendered list.
 *
 * The first source on the browser channel, and it earned it: the page the
 * server sends is a menu, `/Duyurular/Basin` carries no list in its HTML, and
 * there is no feed, sitemap or JSON endpoint behind it. Measured twice - once
 * structurally, once rendered - before reaching for a browser.
 *
 * Worth the cost. This is where the policy rate decision appears, where reserve
 * requirement changes appear, and where the FX rules a company's treasury runs
 * on are announced. A law firm advising anyone who borrows in foreign currency
 * reads this page or reads about it a week late.
 *
 * ---------------------------------------------------------------------------
 * Only the list needs the browser
 * ---------------------------------------------------------------------------
 *
 * Each row carries two links: the announcement's own page and the PDF. The PDF
 * is taken, for two reasons that both matter more than they look.
 *
 * It is the document rather than a page about the document. And it is a plain
 * fetch - a render costs about a dozen requests, so following twelve items
 * through the browser would turn one pass into a hundred and fifty requests
 * against a central bank. One render for the list, plain fetches for everything
 * under it.
 */

const ITEM_RE =
  /<div\s+class="block-collection-box">([\s\S]*?)(?=<div\s+class="block-collection-box">|<\/div>\s*<\/div>\s*<\/div>|$)/gi;

const PDF_LINK_RE = /<a\b[^>]*href="([^"]*\.pdf[^"]*)"/i;
const TITLE_LINK_RE = /<a\b[^>]*class="collection-title"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i;
const DATE_RE = /<div\s+class="collection-tag">\s*([^<]{6,30}?)\s*<\/div>/i;

/** `… Basın Duyurusu (2026-39)` - the institution's own number for the notice. */
const REF_RE = /\((\d{4})-(\d{1,4})\)\s*$/;

export function parseTcmbBasin(html: string, baseUrl: string): AnnouncementItem[] {
  const items: AnnouncementItem[] = [];
  const seen = new Set<string>();

  ITEM_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ITEM_RE.exec(html)) !== null) {
    const block = match[1] ?? '';

    const titleLink = TITLE_LINK_RE.exec(block);
    if (!titleLink) continue;
    const title = plainText(titleLink[2] ?? '');
    if (!title) continue;

    // The PDF when there is one. A notice published only as a page is rare here
    // and still readable, so it falls back rather than being dropped.
    const pdfHref = PDF_LINK_RE.exec(block)?.[1];
    const url = pdfHref
      ? stableWebSphereUrl(absoluteUrl(pdfHref, baseUrl))
      : absoluteUrl(titleLink[1] ?? '', baseUrl);

    if (seen.has(url)) continue;
    seen.add(url);

    const ref = REF_RE.exec(title);

    items.push({
      title,
      url,
      publishedAt: parseTurkishDate(DATE_RE.exec(block)?.[1] ?? ''),
      officialRef: ref ? `${ref[1]}/${ref[2]}` : null,
      unitTr: null,
      isPdf: /\.pdf/i.test(url),
    });
  }

  return items;
}

/**
 * Drop the cache-busting parameter WebSphere hangs off its file links.
 *
 * The raw href is `…/DUY2026-39.pdf?MOD=AJPERES&CACHEID=ROOTWORKSPACE-<guid>-q2d8f4N`.
 * The trailing token is volatile, and a volatile URL is a silent duplicate
 * factory: everything downstream recognises an already-seen document by its URL,
 * so the same announcement would be downloaded, classified and summarised again
 * every time the portal regenerated its cache key.
 *
 * Measured 2026-09-12: `?MOD=AJPERES` alone returns the PDF; dropping the query
 * entirely returns 404. So the parameter that is needed is kept and the one that
 * changes is not.
 */
function stableWebSphereUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (!parsed.searchParams.has('MOD')) return url;
    const mod = parsed.searchParams.get('MOD')!;
    parsed.search = '';
    parsed.searchParams.set('MOD', mod);
    return parsed.toString();
  } catch {
    return url;
  }
}

export function looksLikeTcmbBasin(html: string): boolean {
  // The collection wrapper proves the render completed. Checking for items
  // instead would call a quiet week a failure and open the circuit breaker on a
  // page that loaded perfectly.
  return /class="block-collection"/i.test(html);
}
