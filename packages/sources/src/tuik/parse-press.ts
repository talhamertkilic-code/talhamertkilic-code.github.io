import { z } from 'zod';
import { htmlToText, type AnnouncementItem } from '../announcement.js';

/**
 * TÜİK press releases, from the data portal's own API.
 *
 * Filed for a year as "needs an account", after TÜİK's SDMX service answered
 * 401 and pointed at a Keycloak login. That service is the raw statistics; the
 * press releases are something else, and the portal reads them from
 * `/api/tr/press/*` with no login at all - the bundle only adds a bearer token
 * when a user happens to be signed in. Measured 2026-09-12.
 *
 * The one thing the API asks is the portal's own `X-Requested-With:
 * XMLHttpRequest`: without it the same URL answers 404 "Sayfa bulunamadı". That
 * is the API's contract rather than any defence - robots.txt on this host
 * allows every agent by name, ours included.
 *
 * Why a law firm wants it: the CPI release is not a statistic to a lawyer, it
 * is an operative number. Rent increases on renewal are capped at the
 * twelve-month average (TBK m.344), index-linked contracts move with it, and
 * the bulletin states that average in a sentence a summary can quote:
 * "on iki aylık ortalamalara göre %31,79 artış".
 */

const PORTAL = 'https://veriportali.tuik.gov.tr';

export const TUIK_LATEST_URL = `${PORTAL}/api/tr/press/latest`;

/** The portal's own request headers. Identity headers are added by the fetcher. */
export const TUIK_API_HEADERS: Record<string, string> = {
  'X-Requested-With': 'XMLHttpRequest',
  Accept: 'application/json',
};

const latestSchema = z.object({
  isError: z.boolean().optional(),
  data: z.array(
    z.object({
      name: z.string(),
      period: z.string().nullable().optional(),
      url: z.string(),
      /** To the minute: TÜİK publishes at 10:00, and the window learner can use that. */
      date: z.string(),
      type: z.string().optional(),
      /** 1 is a press release; the others are tables and publications with no text. */
      typeId: z.number(),
    }),
  ),
});

const detailSchema = z.object({
  isError: z.boolean().optional(),
  data: z.object({
    id: z.number(),
    title: z.string(),
    period: z.string().nullable().optional(),
    content: z.string(),
  }),
});

const PRESS_PATH_RE = /^\/tr\/press\/(\d+)$/;

/**
 * The latest press releases, with everything that is not one dropped.
 *
 * The same feed carries statistical tables and publications that link off to
 * the data browser and have no text behind them. A table is not something to
 * summarise, and following one would be a request spent on a spreadsheet.
 */
export function parseTuikLatest(json: string): AnnouncementItem[] {
  const parsed = latestSchema.safeParse(safeJson(json));
  if (!parsed.success || parsed.data.isError) return [];

  const items: AnnouncementItem[] = [];
  const seen = new Set<string>();

  for (const entry of parsed.data.data) {
    if (entry.typeId !== 1 || !PRESS_PATH_RE.test(entry.url)) continue;
    const url = `${PORTAL}${entry.url}`;
    if (seen.has(url)) continue;
    seen.add(url);

    items.push({
      // "Tüketici Fiyat Endeksi, Ağustos 2026": the name alone recurs every
      // month, and a lawyer's inbox would show twelve identical titles a year.
      title: entry.period ? `${entry.name}, ${entry.period}` : entry.name,
      url,
      publishedAt: /^\d{4}-\d{2}-\d{2}/.test(entry.date) ? entry.date.slice(0, 10) : null,
      officialRef: null,
      unitTr: null,
      isPdf: false,
    });
  }

  return items;
}

export function looksLikeTuikLatest(json: string): boolean {
  const parsed = latestSchema.safeParse(safeJson(json));
  return parsed.success && !parsed.data.isError;
}

/** The API address that carries a release's text, from its public page. */
export function tuikPressApiUrl(publicUrl: string): string | null {
  try {
    const match = PRESS_PATH_RE.exec(new URL(publicUrl).pathname);
    return match ? `${PORTAL}/api/tr/press/${match[1]}` : null;
  } catch {
    return null;
  }
}

/**
 * A release's text.
 *
 * The bulletin HTML carries the portal's chart placeholders - "Yükleniyor..."
 * where a graph will be drawn in the browser - and they are removed. They are
 * not the institution's words about anything, and a summary quoting one would
 * be citing a loading spinner.
 */
export function readTuikPress(json: string): { title: string | null; bodyText: string } | null {
  const parsed = detailSchema.safeParse(safeJson(json));
  if (!parsed.success || parsed.data.isError) return null;

  const bodyText = htmlToText(parsed.data.data.content)
    .replace(/\s*Yükleniyor\.{3}\s*/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  // A release is never this short. Below it we have an error dressed as data.
  if (bodyText.length < 200) return null;

  const { title, period } = parsed.data.data;
  return { title: period ? `${title}, ${period}` : title, bodyText };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
