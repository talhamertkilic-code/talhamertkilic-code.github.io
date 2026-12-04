import { z } from 'zod';
import { htmlToText, type AnnouncementItem } from '../announcement.js';

/**
 * Gelir İdaresi Başkanlığı: circulars and private rulings, from the endpoint its
 * own search page calls.
 *
 * GİB's new portal is a Next.js application. Its homepage has no announcement
 * list and `/duyurular` is a 404, but its legislation search page reads from
 * `POST /api/gibportal/mevzuat/{sirkuler|ozelge}/list`, which answers a plain
 * request with JSON and no cookie. For a tax practice this is the part of GİB
 * that matters anyway:
 *
 *   - Sirküler are the administration's own reading of the law, and the place a
 *     deadline extension or a change in how a deduction is applied first
 *     appears. They are not published in the Resmî Gazete, so this is the only
 *     place we can see them.
 *   - Özelgeler are its answers to a taxpayer's specific question, published
 *     anonymised. Not binding on anyone else, and the best evidence there is of
 *     how a tax office will treat the same facts.
 *
 * Each item arrives with its full text, its citable page (`siteLink`), its own
 * number and the law it concerns, so a pass is one request per list and no
 * request per item.
 *
 * Sorted by id, not by the document's own date. Measured 2026-09-12: özelge
 * 39055 is dated 7 August and appeared on 10 September, and a list ordered by
 * ruling date would bury exactly the ones that have just been published.
 *
 * External data is validated with zod before it goes anywhere (CLAUDE.md).
 */

export type GibKind = 'sirkuler' | 'ozelge';

const GIB_API = 'https://gib.gov.tr/api/gibportal/mevzuat';

const itemSchema = z.object({
  id: z.number(),
  title: z.string(),
  description: z.string().nullable(),
  siteLink: z.string().url(),
  /** When it appeared on the site. The date that makes it news. */
  ts: z.string().nullable().optional(),
  ozelgeNo: z.string().nullable().optional(),
  ozelgeTarih: z.string().nullable().optional(),
  sirkulerNo: z.string().nullable().optional(),
  sirkulerTarih: z.string().nullable().optional(),
  kanunTitle: z.string().nullable().optional(),
});

const answerSchema = z.object({
  resultContainer: z.object({ content: z.array(itemSchema) }),
});

/** The list request for one kind, newest by publication, trimmed to a page. */
export function gibListRequest(kind: GibKind, size = 10): {
  url: string;
  method: 'POST';
  body: string;
  contentType: string;
} {
  return {
    url: `${GIB_API}/${kind}/list?page=0&size=${size}&sortFieldName=id&sortType=DESC`,
    method: 'POST',
    // Published and not withdrawn, across every law - the same filter the
    // portal's own search sends.
    body: JSON.stringify({ status: 2, deleted: false, ktype: 99 }),
    contentType: 'application/json',
  };
}

export function parseGibMevzuat(json: string, kind: GibKind): AnnouncementItem[] {
  const parsed = answerSchema.safeParse(safeJson(json));
  if (!parsed.success) return [];

  const items: AnnouncementItem[] = [];
  const seen = new Set<string>();

  for (const entry of parsed.data.resultContainer.content) {
    if (seen.has(entry.siteLink)) continue;
    seen.add(entry.siteLink);

    const number = kind === 'ozelge' ? entry.ozelgeNo : entry.sirkulerNo;
    const title = htmlToText(entry.title).replace(/\s+/g, ' ').trim();
    if (!title || !entry.description) continue;

    items.push({
      // The kind rides in the title: "Sirküler" and "Özelge" carry very
      // different weight, and a lawyer triaging an inbox needs to know which
      // one they are looking at before they open it.
      title: `${kind === 'ozelge' ? 'Özelge' : 'Sirküler'}: ${title}`,
      url: entry.siteLink,
      publishedAt: entry.ts && /^\d{4}-\d{2}-\d{2}/.test(entry.ts) ? entry.ts.slice(0, 10) : null,
      officialRef: number ?? null,
      unitTr: entry.kanunTitle ?? null,
      isPdf: false,
      inlineHtml: entry.description,
    });
  }

  return items;
}

/** A page of results, possibly empty. Anything else is not the endpoint. */
export function looksLikeGibMevzuat(json: string): boolean {
  return answerSchema.safeParse(safeJson(json)).success;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
