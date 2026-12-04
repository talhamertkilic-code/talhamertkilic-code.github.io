import { absoluteUrl, plainText, type AnnouncementItem } from '../announcement.js';

/**
 * The Gazette's "Çeşitli İlânlar", read for the institutions whose own sites we
 * cannot read.
 *
 * Rekabet Kurumu answers our requests with a WAF block page and SEDDK's
 * robots.txt admits Googlebot and no one else. Both still publish in the
 * Resmî Gazete, which we read every day with permission - and the Gazette pass
 * was throwing their notices away, because it drops the whole ilan section as
 * tender notices and job adverts. Most of it is. Not all of it.
 *
 * The page is an index, measured 2026-09-13: each issuing institution is one
 * link to its own PDF - `<a href="20260904-4-9.pdf">Enerji Piyasası Düzenleme
 * Kurumundan:</a>` - so reading it costs one request, and each notice we keep
 * is one more. Only the watched institutions are kept.
 *
 * Why only those two, when EPDK, BDDK and SPK publish here too: we read those
 * institutions directly, and the same event arriving twice - once from the
 * regulator's site, once from its Gazette notice - would put two drafts about
 * one licence revocation in a lawyer's inbox. The Gazette is the fallback for
 * the sources that are closed to us, not a second copy of the open ones.
 */

export interface WatchedIssuer {
  /** Matched against the issuer line, which is how the Gazette names it. */
  pattern: RegExp;
  /** The catalogue source this stands in for, for the operator's reading. */
  sourceKey: string;
  nameTr: string;
}

export const WATCHED_ISSUERS: readonly WatchedIssuer[] = [
  { pattern: /Rekabet\s+Kurumu/i, sourceKey: 'rekabet-kurumu', nameTr: 'Rekabet Kurumu' },
  {
    pattern: /Sigortac[ıi]l[ıi]k\s+ve\s+[ÖO]zel\s+Emeklilik\s+D[üu]zenleme/i,
    sourceKey: 'seddk',
    nameTr: 'Sigortacılık ve Özel Emeklilik Düzenleme ve Denetleme Kurumu',
  },
];

const ISSUER_LINK_RE = /<a\s+href="([^"]+\.pdf)"[^>]*>([\s\S]*?)<\/a>/gi;

/**
 * The watched institutions' notices on one day's page.
 *
 * `publishedAt` comes from the page's own URL (`…/20260904-4.htm`): the notices
 * are the day's Gazette, and the index states its date nowhere else in a form
 * worth trusting.
 */
export function parseCesitliIlanlar(
  html: string,
  baseUrl: string,
  watched: readonly WatchedIssuer[] = WATCHED_ISSUERS,
): AnnouncementItem[] {
  const items: AnnouncementItem[] = [];
  const seen = new Set<string>();
  const date = /(\d{4})(\d{2})(\d{2})-\d+\.htm/i.exec(baseUrl);

  ISSUER_LINK_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ISSUER_LINK_RE.exec(html)) !== null) {
    const issuer = plainText(match[2] ?? '').replace(/\s*:\s*$/, '');
    const hit = watched.find((w) => w.pattern.test(issuer));
    if (!hit) continue;

    const url = absoluteUrl(match[1] ?? '', baseUrl);
    if (seen.has(url)) continue;
    seen.add(url);

    items.push({
      // "Rekabet Kurumu Başkanlığından - Resmî Gazete ilanı": the notice's own
      // subject is inside the PDF, and the summary's subject line will carry it.
      title: `${issuer} — Resmî Gazete ilanı`,
      url,
      publishedAt: date ? `${date[1]}-${date[2]}-${date[3]}` : null,
      officialRef: null,
      unitTr: hit.nameTr,
      isPdf: true,
    });
  }

  return items;
}

/**
 * Is this a day's miscellaneous notices index?
 *
 * Checked on the institution links themselves rather than the heading: a day
 * with no watched issuer is still a valid page, and the page never carries its
 * own section title in a stable place.
 */
export function looksLikeCesitliIlanlar(html: string): boolean {
  return /<a\s+href="[^"]*\d{8}-\d+-\d+\.pdf"/i.test(html);
}

/**
 * Does this notice carry a Turkish national identity number?
 *
 * The channel reads registry-like notices - an insurance agency struck off, a
 * liquidator appointed - and some name private individuals with their T.C.
 * kimlik numbers. Red line #1: no personal data goes to a model. A notice that
 * carries one is recorded and linked for the lawyer, and never summarised.
 *
 * An 11-digit number is only counted when it passes the checksum every T.C.
 * number satisfies, so a decision number or a sum of money in lira does not
 * trip it.
 */
export function containsTurkishNationalId(text: string): boolean {
  // Lowercased in Turkish: "T.C. KİMLİK NO" is how a form prints it, and a
  // JavaScript regex with the `i` flag does not fold "İ" into "i".
  if (/t\.?\s*c\.?\s*kimlik\s*(no|numaras)/.test(text.toLocaleLowerCase('tr'))) return true;
  for (const match of text.matchAll(/\b[1-9]\d{10}\b/g)) {
    if (isValidTcKimlik(match[0])) return true;
  }
  return false;
}

function isValidTcKimlik(value: string): boolean {
  const d = [...value].map(Number);
  if (d.length !== 11 || d[0] === 0) return false;
  const odd = d[0]! + d[2]! + d[4]! + d[6]! + d[8]!;
  const even = d[1]! + d[3]! + d[5]! + d[7]!;
  const tenth = (((odd * 7 - even) % 10) + 10) % 10;
  if (tenth !== d[9]) return false;
  const eleventh = d.slice(0, 10).reduce((a, b) => a + b, 0) % 10;
  return eleventh === d[10];
}
