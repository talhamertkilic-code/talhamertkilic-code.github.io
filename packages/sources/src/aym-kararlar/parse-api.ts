import { z } from 'zod';
import { decodeEntities, type AnnouncementItem } from '../announcement.js';

/**
 * The Anayasa Mahkemesi decision database, read through its own public API.
 *
 * This source was on the browser channel until the browser was pointed at it.
 * Measured 2026-09-12: the decision pages are an application shell, but the
 * application reads everything from two answers to one endpoint -
 * `POST /api/core/public/search` - which works with a plain request, no cookie,
 * no script. The contract ranks a structured endpoint above a browser and this
 * is why that ranking exists:
 *
 *   - One request instead of twenty. The single-page app, opening one decision,
 *     fired its detail search three times plus a string of lookups.
 *   - And it was rate limited for it. On that very page load the server
 *     answered `429 Too Many Requests` (nginx). The browser channel would have
 *     had us throttled by the Constitutional Court's database on the first page
 *     it opened, because the app is noisier than any polite client would be.
 *
 * Only `search` is called. The same app also calls `/uye` and `/kullanici`,
 * which return lists of named people; we have no use for them and do not touch
 * them.
 *
 * External data is validated with zod before it goes anywhere (CLAUDE.md).
 */

export const AYM_API = 'https://kararlarbilgibankasi.anayasa.gov.tr/api/core/public/search';
const DECISION_PAGE = 'https://kararlarbilgibankasi.anayasa.gov.tr/kbb/pages/search';

/** The kinds of decision this adapter reads. Norm review first: it strikes laws. */
export type AymKararTipi = 'NormDenetimi' | 'BireyselBasvuru';

const listEntrySchema = z.object({
  kararTipi: z.string(),
  id: z.string().uuid(),
  kararNo: z.string().nullable().optional(),
  esasNo: z.string().nullable().optional(),
  kararTarihi: z.string().nullable().optional(),
  /** When the Court published it on the database. The date that matters for us. */
  yayinTarihi: z.string().nullable().optional(),
  resmiGazeteTarihi: z.string().nullable().optional(),
  resmiGazeteSayisi: z.union([z.number(), z.string()]).nullable().optional(),
  kararKonusu: z.string().nullable().optional(),
});

const listSchema = z.object({
  total: z.number(),
  data: z.array(listEntrySchema),
});

const detailSchema = z.object({
  data: z
    .array(
      listEntrySchema.extend({
        /** The decision, in full, as HTML. */
        icerik: z.string().nullable().optional(),
      }),
    )
    .min(1),
});

/**
 * The request for the newest decisions of one kind.
 *
 * Sorted by publication on the database rather than by decision date. A
 * decision taken in May can be published in September, and a list ordered by
 * decision date would bury exactly the ones that have just appeared.
 */
export function aymListRequestBody(kararTipi: AymKararTipi, size = 20): string {
  return JSON.stringify({ kararTipi, page: 1, size, sort: 'yayinTarihi', order: 'desc' });
}

/** The request for one decision's full text. */
export function aymDetailRequestBody(id: string, kararTipi: AymKararTipi): string {
  return JSON.stringify({ id, size: 1, kararTipi });
}

/**
 * The human-facing page for a decision - what a lawyer clicks and what we store
 * as the source URL. The API's own URL is a POST to a constant address and
 * identifies nothing; this does.
 */
export function aymDecisionUrl(id: string, kararTipi: AymKararTipi): string {
  const token = Buffer.from(`kbb:${id}`).toString('base64').replace(/=+$/, '');
  return `${DECISION_PAGE}/${kararTipi}?id=${token}&type=${kararTipi}`;
}

/** The decision id back out of that page URL, for building the detail request. */
export function aymIdFromUrl(url: string): string | null {
  try {
    const token = new URL(url).searchParams.get('id');
    if (!token) return null;
    const decoded = Buffer.from(token, 'base64').toString('utf8');
    const match = /^kbb:([0-9a-f-]{36})$/i.exec(decoded);
    return match ? match[1]! : null;
  } catch {
    return null;
  }
}

export function parseAymList(json: string, kararTipi: AymKararTipi): AnnouncementItem[] {
  const parsed = listSchema.safeParse(safeJson(json));
  if (!parsed.success) return [];

  return parsed.data.data.map((entry) => {
    const ref = [entry.esasNo ? `E.${entry.esasNo}` : null, entry.kararNo ? `K.${entry.kararNo}` : null]
      .filter(Boolean)
      .join(', ');
    const subject = entry.kararKonusu ? htmlToText(entry.kararKonusu).slice(0, 220) : '';

    return {
      // The institution's own way of naming a decision, then what it is about.
      // "E.2026/110, K.2026/101" alone tells a lawyer nothing they can triage on.
      title: subject ? `${ref} Sayılı Karar — ${subject}` : `${ref} Sayılı Karar`,
      url: aymDecisionUrl(entry.id, kararTipi),
      publishedAt: entry.yayinTarihi ? entry.yayinTarihi.slice(0, 10) : null,
      officialRef: ref || null,
      unitTr: kararTipi === 'NormDenetimi' ? 'Norm Denetimi' : 'Bireysel Başvuru',
      isPdf: false,
    };
  });
}

export function looksLikeAymList(json: string): boolean {
  return listSchema.safeParse(safeJson(json)).success;
}

/** The decision's full text, or null when the answer is not a decision. */
export function readAymDecision(json: string): { title: string | null; bodyText: string } | null {
  const parsed = detailSchema.safeParse(safeJson(json));
  if (!parsed.success) return null;
  const entry = parsed.data.data[0]!;
  if (!entry.icerik) return null;

  const bodyText = htmlToText(entry.icerik);
  // A decision is never this short. Below it we have an error message dressed as
  // a result, and a summary built on that would be worse than no summary.
  if (bodyText.length < 400) return null;

  return {
    title: entry.kararNo ? `K.${entry.kararNo}` : null,
    bodyText,
  };
}

/**
 * Decision HTML to text, without breaking words the institution split.
 *
 * The Court's editor emits formatting as adjacent inline spans, and it splits
 * words across them: "ileri sürülerek" arrives as
 * `<span>sür</span><span>ül</span><span>erek</span>`. Replacing every tag with a
 * space - the usual shortcut, and the first version of this - produces
 * "ileri sür ül erek".
 *
 * That is not cosmetic here. Every claim in a summary is verified by finding its
 * quote verbatim in this text. The model quotes the sentence as a reader sees
 * it, "ileri sürülerek", which does not appear in "sür ül erek" - so correct
 * summaries fail verification, and the failures look like the model's fault.
 *
 * So inline tags vanish without a trace, and only block-level tags become
 * line breaks.
 */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|tr|h[1-6]|table|ul|ol)>/gi, '\n')
      .replace(/<(?:p|div|li|tr|h[1-6]|table|ul|ol)\b[^>]*>/gi, '')
      // Inline tags: removed outright. This is the line that keeps words whole.
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter((line, i, lines) => line !== '' || (i > 0 && lines[i - 1] !== ''))
    .join('\n')
    .trim();
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
