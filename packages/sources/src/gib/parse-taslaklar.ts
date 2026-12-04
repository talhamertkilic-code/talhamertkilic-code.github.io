import { z } from 'zod';
import { htmlToText, type AnnouncementItem } from '../announcement.js';

/**
 * Gelir İdaresi Başkanlığı's drafts open for comment - a tax change before it
 * is made, and the date by which a firm may still say something about it.
 *
 * Measured 2026-09-14: the portal's "Taslaklar" page (`/mevzuat/arama?tur=
 * taslak`) reads `POST /api/gibportal/mevzuat/taslak/list` - the same family of
 * endpoint as circulars and rulings, answering a plain request with JSON. Each
 * draft arrives with the announcement in full ("… Genel Tebliğ Taslağı
 * hazırlanmıştır. Görüş ve önerilerin … tarihine kadar …"), so a pass is one
 * request and no request per item. There were two open drafts when measured.
 *
 * A draft has no page of its own on the portal - no `siteLink` - so its URL is
 * the drafts page, with the draft's id as a fragment: what a lawyer opens, and
 * distinct per draft for deduplication.
 */

const GIB_API = 'https://gib.gov.tr/api/gibportal/mevzuat';
export const GIB_DRAFTS_PAGE = 'https://gib.gov.tr/mevzuat/arama?tur=taslak';

const draftSchema = z.object({
  id: z.number(),
  title: z.string(),
  description: z.string().nullable(),
  ts: z.string().nullable().optional(),
  timePublishedAt: z.string().nullable().optional(),
});

const answerSchema = z.object({
  resultContainer: z.object({ content: z.array(draftSchema) }),
});

/** The newest drafts, published and not withdrawn - the portal's own filter. */
export function gibDraftsRequest(size = 10): { url: string; method: 'POST'; body: string; contentType: string } {
  return {
    url: `${GIB_API}/taslak/list?page=0&size=${size}&sortFieldName=id&sortType=DESC`,
    method: 'POST',
    body: JSON.stringify({ status: 2, deleted: false }),
    contentType: 'application/json',
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function looksLikeGibTaslaklar(json: string): boolean {
  return answerSchema.safeParse(safeJson(json)).success;
}

export function parseGibTaslaklar(json: string): AnnouncementItem[] {
  const parsed = answerSchema.safeParse(safeJson(json));
  if (!parsed.success) return [];
  return parsed.data.resultContainer.content.flatMap((entry) => {
    const title = htmlToText(entry.title).replace(/\s+/g, ' ').trim();
    if (!title || !entry.description) return [];
    const when = entry.timePublishedAt ?? entry.ts ?? null;
    return [
      {
        // "Taslak" first: a draft carries no obligation yet, and the lawyer
        // triaging the inbox has to see that before anything else.
        title: `Taslak: ${title}`,
        url: `${GIB_DRAFTS_PAGE}#taslak-${entry.id}`,
        publishedAt: when && /^\d{4}-\d{2}-\d{2}/.test(when) ? when.slice(0, 10) : null,
        officialRef: null,
        unitTr: 'Görüşe açılan taslak',
        isPdf: false,
        inlineHtml: entry.description,
      },
    ];
  });
}
