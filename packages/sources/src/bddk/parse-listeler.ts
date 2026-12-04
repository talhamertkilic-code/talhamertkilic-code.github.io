import {
  absoluteUrl,
  parseTurkishDate,
  plainText,
  type AnnouncementItem,
} from '../announcement.js';

/**
 * BDDK's lists: board decisions, drafts, and announcements.
 *
 * This source sat in the catalogue as "connection failed" for a week, and the
 * whole of the failure was a DNS record: `bddk.org.tr` does not resolve and
 * `www.bddk.org.tr` serves the site. Measured 2026-09-13. Everything behind it
 * is plain server-rendered HTML.
 *
 * And it is worth having. Two of these lists exist nowhere else we read:
 *
 *   - "Resmi Gazetede Yayımlanmayan Kurul Kararları" - the Board decisions that
 *     never reach the Gazette. The Resmî Gazete pass cannot see them by
 *     definition, and they include the rules a bank's credit desk runs on
 *     (housing loan limits, development bank lending ceilings).
 *   - "Kuruluş Duyuruları" - licences granted and revoked. A payment
 *     institution, a factoring company or a bank losing its licence is the kind
 *     of event a finance practice hears about from a client if it does not hear
 *     it from us first.
 *
 * Titles carry the decision's own date and number in front -
 * "(30.07.2026- 11537) Tasarruf Finansman Şirketlerinin Faaliyetleri Hk. Kurul
 * Kararı" - and the spacing around the dash varies from row to row, so the
 * prefix is read with a tolerant pattern and lifted off the title rather than
 * left in it.
 */

/** Both lists run back years, newest first. The head is what a pass needs. */
const HEAD = 30;

/**
 * "(30.07.2026- 11537) " / "(11.06.2026 - 11471) " / "(13.02.2025 – 11152) ".
 *
 * Hyphen, en dash or em dash: all three appear on the same page. Measured on
 * the first live pass - rows written with an en dash kept their prefix, came
 * out undated, and slipped past the freshness horizon as though they were new,
 * one of them from February 2024.
 */
const PREFIX_RE = /^\(\s*(\d{1,2}[./]\d{1,2}[./]\d{4})\s*[-–—]\s*(\d{2,6})\s*\)\s*/;

function splitPrefix(title: string): { title: string; date: string | null; number: string | null } {
  const match = PREFIX_RE.exec(title);
  if (!match) return { title, date: null, number: null };
  return {
    title: title.slice(match[0].length).trim() || title,
    date: parseTurkishDate(match[1]!),
    number: match[2]!,
  };
}

/* ------------------------------------------------------------------ *
 * Mevzuat lists: /Mevzuat/Liste/{56,58,...}
 * ------------------------------------------------------------------ */

const MEVZUAT_RE =
  /<a\s+class="mevzuatBaslik[^"]*"\s+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;

/**
 * A legislation list: board decisions not published in the Gazette, drafts,
 * and the other categories that share the markup.
 *
 * Each row links to `/Mevzuat/DokumanGetir/{id}`, which answers with a PDF but
 * carries no `.pdf` in its path - so the item is marked as a PDF here, where the
 * source's behaviour is known, rather than guessed from a URL that gives no
 * hint.
 */
export function parseBddkMevzuatListe(html: string, baseUrl: string): AnnouncementItem[] {
  const items: AnnouncementItem[] = [];
  const seen = new Set<string>();

  MEVZUAT_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MEVZUAT_RE.exec(html)) !== null && items.length < HEAD) {
    const raw = plainText(match[2] ?? '');
    if (!raw) continue;

    const url = absoluteUrl(match[1] ?? '', baseUrl);
    if (seen.has(url)) continue;
    seen.add(url);

    const { title, date, number } = splitPrefix(raw);
    items.push({
      title,
      url,
      publishedAt: date,
      officialRef: number,
      unitTr: null,
      isPdf: /\/Mevzuat\/DokumanGetir\//i.test(url) || /\.pdf(\?|#|$)/i.test(url),
    });
  }

  return items;
}

/**
 * The page skeleton, not the rows: a list that is empty today is still the
 * list, and treating it as a failure would open the circuit breaker on a
 * healthy host over a quiet month.
 */
export function looksLikeBddkMevzuatListe(html: string): boolean {
  return /class="accordionContainer"/i.test(html) || /class="mevzuatBaslik/i.test(html);
}

/* ------------------------------------------------------------------ *
 * Announcement lists: /Duyuru/Liste/{40,48,...}
 * ------------------------------------------------------------------ */

const DUYURU_RE =
  /<a\s+href="(\/Duyuru\/Detay\/\d+)"\s*>[\s\S]*?<span\s+class="gorunenTarih"\s*>\s*([^<]+?)\s*<\/span>([\s\S]*?)<\/span>\s*<\/a>/gi;

/**
 * An announcement list. The date shown is the announcement's; a decision date
 * and number inside the title, when the institution puts one there, is lifted
 * into the reference.
 */
export function parseBddkDuyuruListe(html: string, baseUrl: string): AnnouncementItem[] {
  const items: AnnouncementItem[] = [];
  const seen = new Set<string>();

  DUYURU_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DUYURU_RE.exec(html)) !== null && items.length < HEAD) {
    const raw = plainText(match[3] ?? '');
    if (!raw) continue;

    const url = absoluteUrl(match[1] ?? '', baseUrl);
    if (seen.has(url)) continue;
    seen.add(url);

    const { title, number } = splitPrefix(raw);
    items.push({
      title,
      url,
      publishedAt: parseTurkishDate(match[2] ?? ''),
      // Only the prefix. A number elsewhere in the title - "24.08.2023 tarihli
      // 10655 ve 10656 sayılı Kurul Kararları" - belongs to the decision the
      // announcement is about, and filing the announcement under it would put
      // a citation on a document that never carried it.
      officialRef: number,
      unitTr: null,
      isPdf: false,
    });
  }

  return items;
}

export function looksLikeBddkDuyuruListe(html: string): boolean {
  return /class="kategoriListContainer"/i.test(html) || /\/Duyuru\/Detay\/\d+/.test(html);
}
