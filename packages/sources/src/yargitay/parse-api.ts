import { z } from 'zod';
import { htmlToText, type AnnouncementItem } from '../announcement.js';
import { scrubCourtText } from '../court-text.js';

/**
 * Yargıtay's decision search, read through the endpoint its own page calls.
 *
 * Measured 2026-09-14. `karararama.yargitay.gov.tr` is a server-rendered page
 * whose search goes through two JSON calls: `POST /aramadetaylist` for a list
 * filtered by chamber and sorted by decision date, and `GET /getDokuman?id=` for
 * one decision. Both answer a plain request - no cookie, no script.
 *
 * The page carries Google reCAPTCHA, switched by a flag the server prints into
 * it (`<p id="isDisplayCaptcha">false</p>`). It was off. The day it is on, the
 * list answer stops being a list, `looksLikeYargitayList` says so, the pass
 * records an empty parse and the circuit breaker does the rest. We do not solve
 * CAPTCHAs; a site that asks for one has said no, and the answer is a letter.
 *
 * robots.txt on this host answers 200 with the Justice Ministry's HTML error
 * page - not a robots file, recorded as absent, which is neither a refusal nor
 * permission; our own contract governs, as on every host without one.
 *
 * Read: the Hukuk Genel Kurulu. Its decisions settle disagreements between a
 * chamber and a first-instance court and are what practitioners cite as settled
 * law. The İçtihadı Birleştirme decisions are published in the Resmî Gazete's
 * judicial section and arrive through the Gazette already.
 */

export const YARGITAY_BASE = 'https://karararama.yargitay.gov.tr';
export const YARGITAY_LIST_URL = `${YARGITAY_BASE}/aramadetaylist`;

/** The page's own AJAX headers. Identity headers are the fetcher's to set. */
export const YARGITAY_API_HEADERS: Record<string, string> = {
  'X-Requested-With': 'XMLHttpRequest',
  Accept: 'application/json, */*',
};

export type YargitayKurul = 'Hukuk Genel Kurulu' | 'Ceza Genel Kurulu';

/**
 * The newest decisions of one General Assembly, by decision date.
 *
 * Every field of the page's form is sent, empty where unused: the service
 * answers "Lütfen arama kriterlerini giriniz!" to a body that omits them, and
 * the chamber filter lives in `birimYrgKurulDaire`, not in the select's name.
 */
export function yargitayListRequestBody(kurul: YargitayKurul, pageSize = 20): string {
  return JSON.stringify({
    data: {
      arananKelime: '',
      birimYrgKurulDaire: kurul,
      birimYrgHukukDaire: '',
      birimYrgCezaDaire: '',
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

/** The address of one decision's text - what the page itself opens. */
export function yargitayDocumentUrl(id: string): string {
  return `${YARGITAY_BASE}/getDokuman?id=${encodeURIComponent(id)}`;
}

export function yargitayIdFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.origin !== YARGITAY_BASE) return null;
    const id = parsed.searchParams.get('id');
    return id && /^\d{1,15}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

const listSchema = z.object({
  data: z.object({
    data: z.array(
      z.object({
        id: z.string(),
        daire: z.string(),
        esasNo: z.string().nullable().optional(),
        kararNo: z.string().nullable().optional(),
        kararTarihi: z.string().nullable().optional(),
      }),
    ),
    recordsTotal: z.number().optional(),
  }),
});

const documentSchema = z.object({ data: z.string().min(1) });

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** "01.07.2026" as "2026-07-01", or null. */
function isoDate(value: string | null | undefined): string | null {
  const m = value ? /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value.trim()) : null;
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

export function looksLikeYargitayList(json: string): boolean {
  return listSchema.safeParse(safeJson(json)).success;
}

export function parseYargitayList(json: string, kurul: YargitayKurul): AnnouncementItem[] {
  const parsed = listSchema.safeParse(safeJson(json));
  if (!parsed.success) return [];
  return parsed.data.data.data
    .filter((entry) => entry.daire === kurul)
    .map((entry) => {
      const ref = [entry.esasNo ? `E.${entry.esasNo}` : null, entry.kararNo ? `K.${entry.kararNo}` : null]
        .filter(Boolean)
        .join(', ');
      return {
        title: `Yargıtay ${kurul} ${ref}${entry.kararTarihi ? ` (${entry.kararTarihi})` : ''}`.trim(),
        url: yargitayDocumentUrl(entry.id),
        // The decision's date: the list gives no other. The pass reads court
        // decisions over a longer horizon for this reason (see the registry).
        publishedAt: isoDate(entry.kararTarihi),
        officialRef: ref || null,
        unitTr: kurul,
        isPdf: false,
      };
    });
}

/** One decision's text, cleaned of e-notification codes and addresses; null when the answer is not one. */
export function readYargitayDecision(json: string): { title: string | null; bodyText: string } | null {
  const parsed = documentSchema.safeParse(safeJson(json));
  if (!parsed.success) return null;
  const text = scrubCourtText(htmlToText(parsed.data.data)).trim();
  // Shorter than any decision: an error dressed as a result.
  if (text.length < 300) return null;
  const heading = /^(.*?(?:Genel Kurulu|Dairesi).*?\d{4}\/\d+\s*K\.)/m.exec(text)?.[1] ?? null;
  return { title: heading ? heading.replace(/\s+/g, ' ').trim() : null, bodyText: text };
}
