import { z } from 'zod';
import { parseTurkishDate, plainText, type AnnouncementItem } from '../announcement.js';
import { containsTurkishNationalId } from '../resmi-gazete/parse-ilanlar.js';

/**
 * Sanayi ve Teknoloji Bakanlığı's announcements, from the API its own site reads.
 *
 * Two hosts, two answers, measured 2026-09-12/13:
 *
 *   - `www.sanayi.gov.tr` sits behind an F5 web application firewall that
 *     rejects our requests. We make none there: not for the list, not for the
 *     annex PDFs the announcements link to. Getting past that WAF by some
 *     other route - a browser, a disguise, somebody else's address - is exactly
 *     what we do not do; the way through it is a letter to the ministry.
 *   - `api.sanayi.gov.tr` is the API the site's pages are drawn from. It has no
 *     robots.txt (404) and answers an identified client like any other. Ten
 *     announcements are 21 KB.
 *
 * The list answer carries each announcement's body in full - `pageContent.body`
 * is the HTML the site renders - so the text is read from the one request that
 * brought the list, and the site itself is never asked for anything. What the
 * body does not carry, the annexes, stays unread; their names are kept so the
 * lawyer knows they exist.
 *
 * What is left out, and why:
 *
 *   - Provincial directorates' notices (`note` names the province). Measured,
 *     every one of them is an "İlanen Tebligat" or a "Sanayi Sicil Belge İptali"
 *     - tables of businesses, owners' names, addresses and fines. That is
 *     personal data, it is not regulation, and red line #1 keeps it away from
 *     every model we use. It is dropped before anything reads it.
 *   - Tender notices and job adverts, the same line the Gazette pass draws
 *     around its ilan section.
 */

export const SANAYI_DUYURULAR_URL =
  'https://api.sanayi.gov.tr/api/Duyuru/GetDuyurular?adet=10&sayfa=1&yayinSekli=0';

/** Identity headers are added by the fetcher; this only asks for JSON. */
export const SANAYI_API_HEADERS: Record<string, string> = { Accept: 'application/json' };

/** Where a lawyer reads the announcement - the site's page, not the API. */
const PUBLIC_BASE = 'https://www.sanayi.gov.tr/medya/duyurular/';

const itemSchema = z.object({
  /** The page's slug, and its identity: `ilanen-tebligat34`. */
  did: z.string().min(1),
  /** 1: a page with a body. 2: a single file on the WAF-guarded host. */
  type: z.number(),
  fileName: z.string().nullable().optional(),
  pageContent: z
    .object({
      linkAddress: z
        .array(z.object({ name: z.string().nullable().optional(), text: z.string().nullable().optional() }))
        .nullable()
        .optional(),
      body: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
  /** The province, on a provincial directorate's notice. */
  note: z.string().nullable().optional(),
  /** `11.09.2026` */
  date: z.string(),
  text: z.string(),
});

const listSchema = z.array(itemSchema);

/**
 * Registry notices, tenders and job adverts: never regulation, often people.
 *
 * Matched against the title lowercased in Turkish, never with the `i` flag: a
 * JavaScript regex does not consider "İ" a capital "i", so /ihale ilan/i walks
 * straight past "İhale İlanı" - which is how the first version of this filter
 * let every tender notice through while its test passed for the same reason.
 */
const OUT_OF_SCOPE_RE =
  /tebligat|sicil\s+belge|belge\s+iptal|ihale\s+ilan|personel\s+al[ıi]m|i[şs][çc]i\s+al[ıi]m|s[öo]zle[şs]meli\s+personel/;

export function parseSanayiDuyurular(json: string): AnnouncementItem[] {
  const parsed = listSchema.safeParse(safeJson(json));
  if (!parsed.success) return [];

  const items: AnnouncementItem[] = [];
  const seen = new Set<string>();

  for (const entry of parsed.data) {
    const title = plainText(entry.text);
    if (!title) continue;
    if (entry.note && entry.note.trim() !== '') continue;
    if (OUT_OF_SCOPE_RE.test(title.toLocaleLowerCase('tr'))) continue;

    const url = `${PUBLIC_BASE}${encodeURIComponent(entry.did)}`;
    if (seen.has(url)) continue;
    seen.add(url);

    const base: AnnouncementItem = {
      title,
      url,
      publishedAt: parseTurkishDate(entry.date),
      officialRef: null,
      unitTr: null,
      isPdf: false,
    };

    const body = entry.pageContent?.body ?? '';
    if (entry.type === 1 && body.trim() !== '') {
      items.push({ ...base, inlineHtml: inlineBody(body, entry.pageContent?.linkAddress ?? []) });
    } else {
      // A file-only announcement: its document is on the guarded host, so all
      // there is to go on is the title.
      items.push({ ...base, titleOnly: true });
    }
  }

  return items;
}

/**
 * The body, made safe to read without a request.
 *
 * Images go: the ministry embeds photographs as base64 inside the body - one
 * news post measured 13 MB - and there is nothing in them a summary can cite.
 * Links go too, keeping their words: a link to an annex PDF is on the guarded
 * host, and an inline body that is "a link and a sentence" would otherwise be
 * taken for a wrapper and the PDF followed.
 */
function inlineBody(
  body: string,
  annexes: readonly { name?: string | null | undefined; text?: string | null | undefined }[],
): string {
  const cleaned = body
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/<a\b[^>]*>/gi, '')
    .replace(/<\/a>/gi, '');

  const names = annexes.map((a) => plainText(a.name ?? '')).filter((n) => n !== '');
  return names.length > 0 ? `${cleaned}<p>Ekler: ${names.join('; ')}</p>` : cleaned;
}

/** A list answer, empty or not. Anything else is an error page or a WAF. */
export function looksLikeSanayiDuyurular(json: string): boolean {
  return listSchema.safeParse(safeJson(json)).success;
}

/**
 * The backstop behind the provincial filter.
 *
 * A registry notice that arrives under the ministry's own name, not a
 * province's, would pass the filter. Its table would not pass this: every one
 * measured has an "Adı / Unvanı" or "Adı Soyadı" column, and the Tebligat Kanunu
 * wording that goes with it.
 */
export function sanayiPersonalDataReason(text: string): string | null {
  if (containsTurkishNationalId(text)) {
    return 'Kişisel veri (T.C. kimlik numarası) içeriyor — modele gönderilmedi, bağlantı verildi';
  }
  // Lowercased in Turkish first - "ADI SOYADI" and "İLANEN TEBLİĞ" are how a
  // table header is typed, and the `i` flag does not fold "İ" into "i".
  if (/ad[ıi]\s*(?:\/|ve)?\s*soyad[ıi]|ad[ıi]\s*\/\s*unvan[ıi]|ilanen\s+tebli[ğg]/.test(text.toLocaleLowerCase('tr'))) {
    return 'Kişi adı/adres listesi içeriyor — modele gönderilmedi, bağlantı verildi';
  }
  return null;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
