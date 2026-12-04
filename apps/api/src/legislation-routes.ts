import { z } from 'zod';
import type { AuthProvider } from '@mr/core';
import { legislationUpdatesBetween, type Database, type LegislationUpdateRow } from '@mr/db';
import { authenticate } from './authenticate.js';
import type { HttpResponse } from './unsubscribe.js';

/**
 * Which consolidated instruments changed, and when.
 *
 * The Gazette tells a lawyer that an amending instrument was published. This
 * tells them which text they have been citing now reads differently - including
 * for instruments published years ago, which is the case the Gazette's own index
 * cannot express at all.
 *
 * Global content: the same answer for every firm, no org scoping and nothing
 * personal in it. It is behind authentication because it is product surface, not
 * because the rows are anybody's secret.
 *
 * Deliberately not gated on `client_delivery.enabled`. Solo carries the whole
 * product except sending mail to a firm's own clients, and this is reading, not
 * sending.
 */

export interface LegislationDeps {
  db: Database;
  auth: AuthProvider;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Both parameters come from a query string, so both are parsed rather than
 * trusted. `gun` is capped: an uncapped day count is a way to ask for the whole
 * table through a URL, and no screen needs more than a month.
 */
const querySchema = z.object({
  tarih: z
    .string()
    .regex(ISO_DATE, 'tarih YYYY-AA-GG biçiminde olmalı')
    .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), 'geçersiz tarih')
    .optional(),
  gun: z.coerce.number().int().min(1).max(30).optional(),
  /** `takip=1`: only the laws on the firm's watch list. */
  takip: z.enum(['0', '1']).optional(),
});

function json(status: number, payload: unknown): HttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    headers: { 'Cache-Control': 'no-store, private' },
  };
}

/** Istanbul's today - the date an institution means when it says "today". */
export function istanbulToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** `days` before `iso`, inclusive of both ends when days is 1. */
function daysBefore(iso: string, days: number): string {
  const start = new Date(`${iso}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  return start.toISOString().slice(0, 10);
}

function view(row: LegislationUpdateRow): Record<string, unknown> {
  return {
    mevzuatNo: row.mevzuatNo,
    baslik: row.title,
    tur: row.typeLabel,
    baglanti: row.url,
    // Whether this is one of the laws the firm asked us to watch. The feed says
    // which consolidated text changed; the list says which ones they care about.
    takipte: row.watched,
    pdfMi: row.isPdf,
    // Named for what it is. Calling this "tarih" would read as the date of the
    // change, and it is not: it is when the instrument was first published. The
    // Social Security health communiqué changed on 2026-09-08 and carries 2013
    // here, which is precisely the confusion the name prevents.
    ilkYayimTarihi: row.originalGazetteDate,
    ilkYayimSayisi: row.originalGazetteIssue,
    guncellendigiGun: row.updatedOn,
  };
}

/**
 * GET /mevzuat/guncellenenler?tarih=YYYY-AA-GG&gun=N
 *
 * Grouped by day rather than returned flat, because the question behind the
 * request is "what happened while I was away" and a flat list makes the reader
 * do the grouping.
 */
export async function getLegislationUpdates(
  deps: LegislationDeps,
  authorization: string | undefined,
  params: URLSearchParams,
  now: () => Date = () => new Date(),
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);

  const parsed = querySchema.safeParse({
    ...(params.get('tarih') !== null ? { tarih: params.get('tarih') } : {}),
    ...(params.get('gun') !== null ? { gun: params.get('gun') } : {}),
    ...(params.get('takip') !== null ? { takip: params.get('takip') } : {}),
  });

  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return json(400, {
      error: `Geçersiz parametre: ${first?.path.join('.') || 'sorgu'} — ${first?.message ?? 'beklenmeyen değer'}`,
    });
  }

  const to = parsed.data.tarih ?? istanbulToday(now());
  const days = parsed.data.gun ?? 1;
  const from = daysBefore(to, days);

  const all = await legislationUpdatesBetween(deps.db, from, to, 500, user.orgId);
  const watchedCount = all.filter((row) => row.watched).length;
  // `takip=1` is the question a lawyer actually asks of this screen: did
  // anything I follow change? Filtered here rather than in SQL so the count
  // above is the whole day's answer either way.
  const rows = parsed.data.takip === '1' ? all.filter((row) => row.watched) : all;

  const byDay = new Map<string, Record<string, unknown>[]>();
  for (const row of rows) {
    const day = byDay.get(row.updatedOn) ?? [];
    day.push(view(row));
    byDay.set(row.updatedOn, day);
  }

  return json(200, {
    baslangic: from,
    bitis: to,
    toplam: rows.length,
    /** Of the whole range, how many touch a law on the watch list. */
    takipEttiginiz: watchedCount,
    gunler: [...byDay.entries()].map(([gun, mevzuat]) => ({ gun, mevzuat })),
    notTr:
      'Bu liste, konsolide metni değişen mevzuatı gösterir. Resmî Gazete değiştiren ' +
      'düzenlemeyi yayımlar; burada ise hangi yürürlükteki metnin artık farklı ' +
      'okunduğu yer alır. Tarih alanı mevzuatın ilk yayımına aittir.',
  });
}
