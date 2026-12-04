import { randomBytes } from 'node:crypto';
import { APPROVER_ROLES, isComputedBasis, requireRole, type AuthProvider } from '@mr/core';
import {
  calendarFeedItems,
  hasCalendarFeed,
  listCalendar,
  removeCalendarFeed,
  setCalendarFeed,
  type Database,
} from '@mr/db';
import { sha256 } from '@mr/delivery';
import { renderIcs } from './ics.js';
import { authenticate } from './oauth-routes.js';
import type { HttpResponse } from './unsubscribe.js';
import { badRequest } from './validation.js';

/**
 * The compliance calendar: the dates the firm's regulations set, in the panel
 * and at an address a calendar app subscribes to.
 *
 * Every plan has it. It carries no client data, and a Solo lawyer tracking
 * their own practice needs "when does this enter into force" as much as a firm
 * writing to clients does.
 */

export interface CalendarDeps {
  db: Database;
  auth: AuthProvider;
  /** The site's origin: the subscription address and every link in the feed are built on it. */
  publicBaseUrl: string;
  log?: (event: Record<string, unknown>) => void;
  /** Injected in tests; production wants the real clock. */
  now?: () => Date;
}

function json(status: number, payload: unknown): HttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    headers: { 'Cache-Control': 'no-store, private' },
  };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SPAN_DAYS = 800;

function istanbulToday(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function shift(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function validDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** GET /takvim?baslangic=YYYY-MM-DD&bitis=YYYY-MM-DD - defaults to the last month and the next thirteen. */
export async function getCalendar(
  deps: CalendarDeps,
  authorization: string | undefined,
  query: URLSearchParams,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);

  const today = istanbulToday((deps.now ?? (() => new Date()))());
  const from = query.get('baslangic') ?? shift(today, -30);
  const to = query.get('bitis') ?? shift(today, 400);
  if (!validDate(from) || !validDate(to)) return badRequest('`baslangic` ve `bitis` YYYY-AA-GG biçiminde olmalı.');
  if (from > to) return badRequest('`baslangic`, `bitis`ten sonra olamaz.');
  const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (span > MAX_SPAN_DAYS) return badRequest(`Aralık en fazla ${MAX_SPAN_DAYS} gün olabilir.`);

  const [items, feed] = await Promise.all([
    listCalendar(deps.db, user.orgId, { from, to }),
    hasCalendarFeed(deps.db, user.orgId),
  ]);

  return json(200, {
    bugun: today,
    aralik: { baslangic: from, bitis: to },
    takvim: items.map((i) => ({
      belgeId: i.documentId,
      tur: i.kind === 'effective' ? 'yururluk' : 'son_tarih',
      tarih: i.dueOn,
      dayanak: i.basis,
      // A computed date is arithmetic on a period the text gives; the screen asks for it to be checked.
      hesaplandi: isComputedBasis(i.basis),
      alinti: i.quote,
      konu: i.subjectTr,
      belgeBasligi: i.documentTitle,
      resmiReferans: i.officialRef,
      kaynak: i.sourceNameTr,
      taslakId: i.draftId,
      taslakDurumu: i.draftStatus,
      aciliyet: i.urgency,
      muvekkilSayisi: i.recipientCount,
    })),
    abonelik: feed ? { var: true, olusturuldu: feed.since.toISOString() } : { var: false },
  });
}

/**
 * POST /takvim/abonelik - a new subscription address, replacing any earlier one.
 *
 * The address is shown once, here: only its hash is kept. A lawyer or the
 * owner may make one; an assistant may not, because the address is a standing
 * credential to the firm's calendar that works without signing in.
 */
export async function postCalendarFeed(deps: CalendarDeps, authorization: string | undefined): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, APPROVER_ROLES, 'takvim aboneliği oluşturma');

  const token = randomBytes(32).toString('base64url');
  const { replaced } = await setCalendarFeed(deps.db, user.orgId, { tokenHash: sha256(token), userId: user.userId });
  const address = `${deps.publicBaseUrl.replace(/\/+$/, '')}/takvim/ics/${token}`;

  // Never the token: a log line is a copy of the credential with weaker access rules.
  deps.log?.({ event: 'calendar_feed_created', orgId: user.orgId, replaced });

  return json(201, {
    adres: address,
    webcal: address.replace(/^https?:\/\//, 'webcal://'),
    oncekiGecersiz: replaced,
    notTr: replaced
      ? 'Yeni adres oluşturuldu; önceki adres artık çalışmıyor. Takvim uygulamalarında yeni adresi ekleyin.'
      : 'Bu adresi yalnızca takvim uygulamanıza ekleyin. Adresi bilen herkes takvimi görebilir; paylaşıldıysa yenisini oluşturun.',
  });
}

/** DELETE /takvim/abonelik - the address stops working, for every app subscribed to it. */
export async function deleteCalendarFeed(deps: CalendarDeps, authorization: string | undefined): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, APPROVER_ROLES, 'takvim aboneliğini kaldırma');
  const { removed } = await removeCalendarFeed(deps.db, user.orgId);
  deps.log?.({ event: 'calendar_feed_removed', orgId: user.orgId, removed });
  return json(200, { kaldirildi: removed });
}

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * GET /takvim/ics/:token - what a calendar app fetches. No session: the token is
 * the credential, and an unknown or replaced one is a 404 the app shows as a
 * sync error.
 */
export async function getCalendarIcs(deps: CalendarDeps, token: string): Promise<HttpResponse> {
  const notFound: HttpResponse = {
    status: 404,
    contentType: 'text/plain; charset=utf-8',
    body: 'Takvim adresi bulunamadı ya da yenilendi.',
    headers: { 'Cache-Control': 'no-store' },
  };
  if (!TOKEN.test(token)) return notFound;

  const now = (deps.now ?? (() => new Date()))();
  const today = istanbulToday(now);
  const items = await calendarFeedItems(deps.db, sha256(token), { from: shift(today, -90), to: shift(today, 730) });
  if (!items) return notFound;

  return {
    status: 200,
    contentType: 'text/calendar; charset=utf-8',
    body: renderIcs(items, { panelBaseUrl: deps.publicBaseUrl, now }),
    headers: {
      // Private: the address is a credential, and a shared cache keyed on it would hold the firm's calendar.
      'Cache-Control': 'private, max-age=900',
      'Content-Disposition': 'inline; filename="mevzudar-uyum-takvimi.ics"',
      'X-Robots-Tag': 'noindex',
    },
  };
}
