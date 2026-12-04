import { z } from 'zod';
import { decodeEntities, htmlToText, type AnnouncementItem } from '../announcement.js';
import { scrubCourtText } from '../court-text.js';

/**
 * Danıştay's decision search - the same Justice Ministry platform as
 * Yargıtay's, read the same way.
 *
 * Measured 2026-09-14: `POST /aramadetaylist` with a `daire` filter answers a
 * plain request with JSON, newest first by decision date. One decision is
 * `GET /getDokuman?id=…&arananKelime=` (the second parameter is required, and
 * empty is fine), and unlike Yargıtay's it answers with an HTML page: the
 * decision sits entity-escaped inside `<p id="hiddencontent">`, which the page's
 * script renders. That page is also what a lawyer should open, so it is the
 * item's URL.
 *
 * reCAPTCHA is wired in the same way (`isDisplayCaptcha`, off when measured).
 * If it comes on, the list stops parsing and the source stops - we never solve
 * one.
 *
 * Read: the İdari Dava Daireleri Kurulu and the Vergi Dava Daireleri Kurulu.
 * Their decisions settle administrative and tax law between the chambers, and
 * the İDDK's annul regulations outright - "Subay Sicil Yönetmeliği'nin 60.
 * maddesinin … iptaline" is a rule changing for everyone it covers. İçtihatları
 * Birleştirme Kurulu decisions come through the Resmî Gazete.
 *
 * Danıştay prints each party's UETS e-notification code. `scrubCourtText` takes
 * them out before anything is stored or read by a model (red line #1).
 */

export const DANISTAY_BASE = 'https://karararama.danistay.gov.tr';
export const DANISTAY_LIST_URL = `${DANISTAY_BASE}/aramadetaylist`;

export const DANISTAY_API_HEADERS: Record<string, string> = {
  'X-Requested-With': 'XMLHttpRequest',
  Accept: 'application/json, */*',
};

export type DanistayKurul = 'İdare Dava Daireleri Kurulu' | 'Vergi Dava Daireleri Kurulu';

export function danistayListRequestBody(kurul: DanistayKurul, pageSize = 20): string {
  return JSON.stringify({
    data: {
      arananKelime: '',
      searchType: '',
      daire: kurul,
      mevzuatNumarasi: '',
      mevzuatAdi: '',
      madde: '',
      esasYil: '',
      esasIlkSiraNo: '',
      esasSonSiraNo: '',
      kararYil: '',
      kararIlkSiraNo: '',
      kararSonSiraNo: '',
      baslangicTarihi: '',
      bitisTarihi: '',
      siralama: '3',
      siralamaDirection: 'desc',
      pageSize,
      pageNumber: 1,
    },
  });
}

/** The decision's own page. `arananKelime` is required by the service, empty or not. */
export function danistayDocumentUrl(id: string): string {
  return `${DANISTAY_BASE}/getDokuman?id=${encodeURIComponent(id)}&arananKelime=`;
}

const listSchema = z.object({
  data: z.object({
    data: z.array(
      z.object({
        id: z.string(),
        daireKurul: z.string(),
        esasNo: z.string().nullable().optional(),
        kararNo: z.string().nullable().optional(),
        kararTarihi: z.string().nullable().optional(),
      }),
    ),
    recordsTotal: z.number().optional(),
  }),
});

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function isoDate(value: string | null | undefined): string | null {
  const m = value ? /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value.trim()) : null;
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

export function looksLikeDanistayList(json: string): boolean {
  return listSchema.safeParse(safeJson(json)).success;
}

export function parseDanistayList(json: string, kurul: DanistayKurul): AnnouncementItem[] {
  const parsed = listSchema.safeParse(safeJson(json));
  if (!parsed.success) return [];
  return parsed.data.data.data
    .filter((entry) => entry.daireKurul === kurul)
    .map((entry) => {
      const ref = [entry.esasNo ? `E.${entry.esasNo}` : null, entry.kararNo ? `K.${entry.kararNo}` : null]
        .filter(Boolean)
        .join(', ');
      return {
        title: `Danıştay ${kurul} ${ref}${entry.kararTarihi ? ` (${entry.kararTarihi})` : ''}`.trim(),
        url: danistayDocumentUrl(entry.id),
        publishedAt: isoDate(entry.kararTarihi),
        officialRef: ref || null,
        unitTr: kurul,
        isPdf: false,
      };
    });
}

/** One decision out of its page, cleaned of e-notification codes and addresses. */
export function readDanistayDecision(html: string): { title: string | null; bodyText: string } | null {
  const hidden = /<p[^>]*id="hiddencontent"[^>]*>([\s\S]*?)<\/p>\s*(?:<script|<div|<\/body|$)/i.exec(html)?.[1]
    ?? /<p[^>]*id="hiddencontent"[^>]*>([\s\S]*?)<\/p>/i.exec(html)?.[1];
  if (!hidden) return null;
  const text = scrubCourtText(htmlToText(decodeEntities(hidden))).trim();
  if (text.length < 300) return null;
  const heading = /(DANIŞTAY\s+.*?\d{4}\/\d+\s*K\.)/.exec(text)?.[1] ?? null;
  return { title: heading ? heading.replace(/\s+/g, ' ').trim() : null, bodyText: text };
}
