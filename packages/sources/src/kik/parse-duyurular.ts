import { z } from 'zod';
import { plainText, type AnnouncementItem } from '../announcement.js';

/**
 * Kamu İhale Kurumu announcements, from the endpoint its own page calls.
 *
 * `/TumDuyurular.aspx` has no announcement in its HTML: the page runs
 * `$.ajax({ url: "DuyuruDataGetir.ashx", data: "katID=0" })` and draws the list
 * from the answer. That endpoint answers a plain GET with JSON and no cookie, so
 * the browser channel this source was filed under is not needed. The detail
 * pages behind each item are ordinary server-rendered HTML.
 *
 * The endpoint returns the institution's entire announcement history - 262
 * items, measured 2026-09-12 - newest first, with no paging parameter. Only the
 * head is read. Taking all of it would have the pass walk back through years of
 * exam results and protocol signings three at a time, paying to classify each,
 * and handing a newly subscribed firm drafts about 2019.
 *
 * External data is validated with zod before it goes anywhere (CLAUDE.md).
 */

export const KIK_LIST_URL = 'https://kik.gov.tr/DuyuruDataGetir.ashx?katID=0';

/** How much of the history to read. A month or two, at this institution's pace. */
const HEAD = 30;

const entrySchema = z.object({
  DuyuruBaslik: z.string(),
  DuyuruID: z.union([z.string(), z.number()]).transform(String),
  DuyuruTarih: z.string(),
  DuyuruLink: z.string().min(1),
});

const listSchema = z.array(entrySchema);

/** Three-letter month names, as KİK prints them: "Cum, Eyl 4, 2026". */
const MONTHS: Record<string, string> = {
  oca: '01', şub: '02', sub: '02', mar: '03', nis: '04', may: '05', haz: '06',
  tem: '07', ağu: '08', agu: '08', eyl: '09', eki: '10', kas: '11', ara: '12',
};

/**
 * "Cum, Eyl 4, 2026" to `2026-09-04`.
 *
 * Null when it does not parse, never today: a publication date is evidence, and
 * one we made up would sit next to a document a lawyer may cite.
 */
export function parseKikDate(input: string): string | null {
  const match = /([A-Za-zÇĞİÖŞÜçğıöşü]{3})\w*\s+(\d{1,2}),\s*(\d{4})/.exec(input.trim());
  if (!match) return null;
  const month = MONTHS[match[1]!.toLocaleLowerCase('tr')];
  if (!month) return null;
  return `${match[3]}-${month}-${match[2]!.padStart(2, '0')}`;
}

/**
 * The public page for an announcement, exactly as KİK's own `DuyuruOpen`
 * builds it: `/Duyuru/<id>/<link>.html`.
 */
export function kikAnnouncementUrl(id: string, link: string): string {
  return `https://kik.gov.tr/Duyuru/${encodeURIComponent(id)}/${encodeURIComponent(link)}.html`;
}

export function parseKikDuyurular(json: string): AnnouncementItem[] {
  const parsed = listSchema.safeParse(safeJson(json));
  if (!parsed.success) return [];

  const items: AnnouncementItem[] = [];
  const seen = new Set<string>();

  for (const entry of parsed.data.slice(0, HEAD)) {
    const title = plainText(entry.DuyuruBaslik);
    if (!title) continue;
    const url = kikAnnouncementUrl(entry.DuyuruID, entry.DuyuruLink);
    if (seen.has(url)) continue;
    seen.add(url);

    items.push({
      title,
      url,
      publishedAt: parseKikDate(entry.DuyuruTarih),
      officialRef: null,
      unitTr: null,
      isPdf: false,
    });
  }

  return items;
}

/** An array of announcements, possibly empty. Anything else is not the endpoint. */
export function looksLikeKikDuyurular(json: string): boolean {
  return listSchema.safeParse(safeJson(json)).success;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
