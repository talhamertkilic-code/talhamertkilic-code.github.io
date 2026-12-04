import { z } from 'zod';
import { htmlToText, type AnnouncementItem } from '../announcement.js';

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Bills before the Grand National Assembly - a change to the law before it is
 * law.
 *
 * Measured 2026-09-14. `www.tbmm.gov.tr/yasama/kanun-teklifleri` is a form
 * whose results page draws its table from `GET /Yasama/Kanun-Teklifleri-Sonuc-
 * Sayfa`, a DataTables server-side endpoint. That endpoint answers a plain GET
 * with JSON - no cookie, no anti-forgery token - provided every parameter the
 * page sends is present; with fewer it answers an empty table rather than an
 * error. Newest first by default: the current term's bills, 4,084 of them when
 * measured.
 *
 * robots.txt on www.tbmm.gov.tr answers 200 with an empty body: not a robots
 * file, recorded as absent.
 *
 * What is read is the Assembly's own statement of each bill's purpose - "Teklif
 * ile; … amaçlanmaktadır." - which the list carries. The bill itself is a PDF on
 * cdn.tbmm.gov.tr and stays the link a lawyer opens, but it is not read: measured
 * on the first live run, it is a scan - a cover letter and pages of handwritten
 * signatures in front of the articles - so reading it meant transcribing images
 * ($0.48 for one bill) and a text no quote could be checked against. The purpose
 * statement is the institution's wording, checkable, and one request cheaper.
 *
 * Not every bill. Most are submitted by one or a few members and are never
 * debated; a firm told about each of them would stop reading the source within a
 * week. A bill carrying at least twenty signatures - which is how a party group
 * submits the bills it means to pass - is read; so is anything the list shows
 * past committee. Enacted bills are left to the Resmî Gazete, which publishes
 * the law itself a few days later.
 */

export const TBMM_ORIGIN = 'https://www.tbmm.gov.tr';

/** Party-group bills, the ones that pass, carry this many signatures or more. */
export const TBMM_MIN_SIGNERS = 20;

const ZERO = '00000000-0000-0000-0000-000000000000';

/** The list request, with every parameter the page's own table sends. */
export function tbmmListUrl(length = 25): string {
  const q = new URLSearchParams();
  q.set('draw', '1');
  ['donemiVeYasamaYili', 'esasNo', 'baskanligaGelisTarihi', 'onergeninOzeti'].forEach((column, i) => {
    q.set(`columns[${i}][data]`, column);
    q.set(`columns[${i}][name]`, column);
    q.set(`columns[${i}][searchable]`, 'true');
    q.set(`columns[${i}][orderable]`, i === 3 ? 'false' : 'true');
    q.set(`columns[${i}][search][value]`, '');
    q.set(`columns[${i}][search][regex]`, 'false');
  });
  const rest: [string, string][] = [
    ['start', '0'], ['length', String(length)], ['search[value]', ''], ['search[regex]', 'false'],
    // "Son Dönem Tüm Yasama Yılları", "Tüm Gruplar", "Tüm Milletvekilleri", "Tüm Durumlar".
    ['DonemYasamaYili', ZERO], ['TaksimNo', '0'], ['TeklifSicil', ZERO], ['IlkImzaSahibi', 'false'], ['SonDurumu', ZERO],
    ['EsasNumarasi', ''], ['BaslangicTarihi', ''], ['BitisTarihi', ''], ['MetinArama', ''], ['IcerikArama', ''],
    ['DonemYasamaYillari', ''], ['KanunGruplari', ''], ['TeklifSahibiMillletvekilleri', ''], ['SonDurumlar', ''],
    ['DataTableVMProp[draw]', '0'], ['DataTableVMProp[start]', '0'], ['DataTableVMProp[length]', '0'],
    ['DataTableVMProp[search][value]', ''], ['DataTableVMProp[search][regex]', 'false'],
  ];
  for (const [k, v] of rest) q.set(k, v);
  return `${TBMM_ORIGIN}/Yasama/Kanun-Teklifleri-Sonuc-Sayfa?${q.toString()}`;
}

export const TBMM_API_HEADERS: Record<string, string> = {
  'X-Requested-With': 'XMLHttpRequest',
  Accept: 'application/json, text/javascript, */*; q=0.01',
};

const listSchema = z.object({
  recordsTotal: z.number(),
  data: z.union([
    z.array(
      z.object({
        donemiVeYasamaYili: z.string(),
        esasNo: z.string(),
        baskanligaGelisTarihi: z.string(),
        onergeninOzeti: z.string(),
      }),
    ),
    // An empty table comes back as an empty string, not an empty array.
    z.literal(''),
  ]),
});

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export interface TbmmBill {
  term: string;
  esasNo: string;
  submittedOn: string | null;
  title: string;
  purpose: string;
  status: string;
  signers: number;
  textUrl: string | null;
  pageUrl: string | null;
}

/** How many members signed, from "X Milletvekili A, Y Milletvekili B ve 120 Milletvekili". */
export function countSigners(header: string): number {
  const text = header.replace(/\s+/g, ' ').trim();
  const more = /\bve\s+(\d+)\s+Milletvekili\s*$/.exec(text);
  const named = (text.replace(/\bve\s+\d+\s+Milletvekili\s*$/, '').match(/Milletvekili\b/g) ?? []).length;
  return named + (more ? Number(more[1]) : 0);
}

export function readTbmmBills(json: string): TbmmBill[] | null {
  const parsed = listSchema.safeParse(safeJson(json));
  if (!parsed.success) return null;
  if (parsed.data.data === '') return [];
  return parsed.data.data.map((row) => {
    const html = row.onergeninOzeti;
    const parts = html.split(/<span class="line"><\/span>/);
    const header = htmlToText(/<b>([\s\S]*?)<\/b>/.exec(parts[0] ?? '')?.[1] ?? '');
    const status = /Son Durumu\s*:\s*([^<]+)</.exec(html)?.[1]?.trim() ?? '';
    const text = /href="(https:\/\/cdn\.tbmm\.gov\.tr\/[^"]+\.pdf)"/i.exec(html)?.[1] ?? null;
    const page = /href="(\/Yasama\/KanunTeklifi\/[0-9a-f-]{36})"/i.exec(html)?.[1] ?? null;
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(row.baskanligaGelisTarihi.trim());
    return {
      term: row.donemiVeYasamaYili,
      esasNo: row.esasNo,
      submittedOn: m ? `${m[3]}-${m[2]}-${m[1]}` : null,
      title: htmlToText(parts[1] ?? '').replace(/\s+/g, ' ').trim(),
      purpose: htmlToText(parts[2] ?? '').replace(/\s+/g, ' ').trim(),
      status,
      signers: countSigners(header),
      textUrl: text,
      pageUrl: page ? `${TBMM_ORIGIN}${page}` : null,
    };
  });
}

export function looksLikeTbmmTeklifler(json: string): boolean {
  return readTbmmBills(json) !== null;
}

/** A bill worth a firm's attention: broadly signed or past committee, not yet law, with a text to read. */
export function isBillToRead(bill: TbmmBill): boolean {
  if (!bill.textUrl || !bill.title) return false;
  const status = bill.status.toLocaleUpperCase('tr');
  if (status.includes('KANUNLAŞTI')) return false;
  if (/(GERİ ALINDI|HÜKÜMSÜZ|İADE)/.test(status)) return false;
  const pastCommittee = status !== '' && !status.includes('KOMİSYONDA');
  return bill.signers >= TBMM_MIN_SIGNERS || pastCommittee;
}

/**
 * What the pass reads for a bill: its title, the Assembly's purpose statement
 * and where it stands. No member's name - the count says whose bill it is.
 * No link either, so a short statement cannot turn into a fetch of the scan.
 *
 * The date is written the way a Turkish summary will write it, 10.08.2026: the
 * summary's facts are checked against this text character for character, and
 * measured on the first live run, a bill written up from "2026-08-10" was
 * rejected for stating a date its source did not.
 */
export function billBodyHtml(bill: TbmmBill): string {
  const submitted = bill.submittedOn ? bill.submittedOn.split('-').reverse().join('.') : '-';
  return [
    `<p>${escapeHtml(bill.title)}</p>`,
    `<p>${escapeHtml(bill.purpose)}</p>`,
    `<p>Esas No: ${escapeHtml(bill.esasNo)} · Dönem ve yasama yılı: ${escapeHtml(bill.term)} · ` +
      `Başkanlığa geliş tarihi: ${submitted} · Son durumu: ${escapeHtml(bill.status || '-')} · ` +
      `İmza: ${bill.signers} milletvekili. Bu bir kanun teklifidir; yasalaşmamıştır.</p>`,
  ].join('\n');
}

export function parseTbmmTeklifler(json: string): AnnouncementItem[] {
  return (readTbmmBills(json) ?? []).filter(isBillToRead).map((bill) => ({
    // The title the Assembly gives the bill; "Kanun Teklifi" is part of it, so a
    // summary cannot mistake a proposal for a law.
    title: bill.title,
    // The bill's own text: what a lawyer opens, and what we deduplicate on.
    url: bill.textUrl as string,
    publishedAt: bill.submittedOn,
    officialRef: `Esas ${bill.esasNo} (${bill.term})`,
    unitTr: `Kanun teklifi · ${bill.status.toLocaleLowerCase('tr') || 'durumu belirtilmemiş'}`,
    isPdf: true,
    inlineHtml: billBodyHtml(bill),
  }));
}
