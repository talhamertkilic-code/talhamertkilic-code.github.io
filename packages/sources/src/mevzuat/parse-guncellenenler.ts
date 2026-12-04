import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';

/**
 * Parser for the "BUGÜN GÜNCELLENENLER" table on mevzuat.gov.tr.
 *
 * The Mevzuat Bilgi Sistemi holds the *consolidated* text of Turkish
 * legislation - the version in force today, with every amendment folded in.
 * Its home page carries a table of the instruments whose consolidated text was
 * rewritten today, and that table is server-rendered, which makes this a
 * structured route rather than a browser one (CLAUDE.md channel priority).
 *
 * Why it is worth a source of its own, given we already read the Gazette:
 *
 * The Gazette publishes the *amending* instrument - "Regulation amending the
 * Regulation on X". It never says which consolidated text now reads
 * differently, and a lawyer's question is almost always the second one. This
 * table answers it directly: measured on 2026-09-09, it named the Social
 * Security Institution's Health Implementation Communiqué, an instrument
 * originally published in 2013, as having changed that day.
 *
 * That example is also the trap. The Gazette date and issue printed on each row
 * belong to the instrument's *original* publication, not to today's amendment -
 * 24.03.2013 / issue 28597 for that row. Reading them as "when this changed"
 * would date every entry wrongly, and would also make the two sources look
 * joinable on issue number when they are not. The field names here say
 * `original` for that reason.
 */

export interface LegislationUpdate {
  /** Registry number within its type, e.g. 46272. Printed in the first column. */
  mevzuatNo: number;
  /** Type code used by the site's own URLs: 1 = kanun, 7 = kurum yönetmeliği... */
  mevzuatTur: number;
  /** Which republication series ("tertip") the instrument belongs to. */
  tertip: number;
  title: string;
  /** Type as printed, e.g. "Üniversite Yönetmelikleri", "Cumhurbaşkanı Kararları". */
  typeLabel: string | null;
  /** Canonical, citable URL of the consolidated text. */
  url: string;
  /** True when that URL is a PDF, which needs a different reader from HTML. */
  isPdf: boolean;
  /**
   * Gazette date of the instrument's ORIGINAL publication, ISO. Not the date of
   * today's change - see the note above.
   */
  originalGazetteDate: string | null;
  /** Gazette issue number of that original publication. */
  originalGazetteIssue: number | null;
}

const BASE = 'https://www.mevzuat.gov.tr';

/**
 * The tab holding the table. An id rather than the table's class: the page
 * carries one table today, but anchoring on "the only table" would silently
 * start reading a different one the day they add a second.
 */
const CONTAINER = '#bugunGuncellenenMevzuat';

/** `dd.mm.yyyy` as printed, to ISO. Null for anything that is not a date. */
function toIsoDate(printed: string): string | null {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(printed.trim());
  if (!match) return null;
  const [, day, month, year] = match;
  return `${year}-${month}-${day}`;
}

/**
 * Values sit in bare text nodes after their `<i>` labels, so the row reads as
 * "…Tertip: 5 Resmî Gazete Tarihi: 08.09.2026 Resmî Gazete Sayısı: 33364" once
 * flattened. Taking each value by the label in front of it survives the columns
 * being reordered, and survives a value being absent - which happens for
 * instruments that never appeared in the Gazette at all.
 */
function afterLabel(text: string, label: RegExp): string | null {
  const match = label.exec(text);
  return match?.[1]?.trim() ?? null;
}

export function parseGuncellenenler(html: string): LegislationUpdate[] {
  const $ = cheerio.load(html);
  const updates: LegislationUpdate[] = [];

  $(`${CONTAINER} table tbody tr`).each((_, row) => {
    const $row = $(row);

    const href = $row.find('a[href]').first().attr('href');
    if (href === undefined) return;

    // The identity comes from the link, not from the printed number: the link
    // carries all three parts of the key, and a row without one is a header or
    // a spacer.
    const identity = readIdentity(href);
    if (identity === null) return;

    // The title is the italic inside the link; the metadata is the italics
    // after it. Taking the first `<i>` under an `<a>` keeps the two apart.
    const title = $row.find('a i').first().text().replace(/\s+/g, ' ').trim();
    if (title === '') return;

    const flat = $row.text().replace(/\s+/g, ' ').trim();

    updates.push({
      ...identity,
      title,
      typeLabel: readTypeLabel($, row),
      url: absolute(href),
      isPdf: /\.pdf(?:$|\?)/i.test(href),
      originalGazetteDate: toIsoDate(afterLabel(flat, /Resmî Gazete Tarihi:\s*([\d.]+)/) ?? ''),
      originalGazetteIssue: numberOrNull(afterLabel(flat, /Resmî Gazete Sayısı:\s*(\d+)/)),
    });
  });

  return updates;
}

/**
 * The site links an instrument two different ways, and both appear in the same
 * table: a query string for texts it renders itself, and a file whose name
 * encodes the same key for the ones it serves as PDF -
 * `/MevzuatMetin/20.5.11782.pdf` is type 20, tertip 5, number 11782.
 *
 * Handling only the first shape silently dropped two of the nine rows on the
 * recorded day, and both were Presidential Decisions - the class of instrument
 * most likely to matter to a client. Nothing would have reported the loss: the
 * parser returned a plausible list, just a shorter one.
 */
function readIdentity(
  href: string,
): Pick<LegislationUpdate, 'mevzuatNo' | 'mevzuatTur' | 'tertip'> | null {
  const query = href.indexOf('?');
  if (query >= 0) {
    const params = new URLSearchParams(href.slice(query + 1));
    const mevzuatNo = Number(params.get('MevzuatNo'));
    const mevzuatTur = Number(params.get('MevzuatTur'));
    const tertip = Number(params.get('MevzuatTertip'));
    if (!Number.isFinite(mevzuatNo) || !Number.isFinite(mevzuatTur)) return null;
    return { mevzuatNo, mevzuatTur, tertip: Number.isFinite(tertip) ? tertip : 0 };
  }

  const file = /\/MevzuatMetin\/(\d+)\.(\d+)\.(\d+)\.pdf$/i.exec(href);
  if (file === null) return null;
  return {
    mevzuatTur: Number(file[1]),
    tertip: Number(file[2]),
    mevzuatNo: Number(file[3]),
  };
}

function absolute(href: string): string {
  if (/^https?:\/\//i.test(href)) return href;
  return `${BASE}/${href.replace(/^\/+/, '')}`;
}

/**
 * The type sits in the first `<i>` that is not inside the link - "Üniversite
 * Yönetmelikleri" - immediately before the "Tertip:" label.
 */
function readTypeLabel($: cheerio.CheerioAPI, row: AnyNode): string | null {
  const label = $(row)
    .find('i')
    .filter((_, el) => $(el).closest('a').length === 0)
    .first()
    .text()
    .replace(/\s+/g, ' ')
    .trim();
  return label === '' ? null : label;
}

function numberOrNull(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Did we get the page we asked for?
 *
 * The gate `politeFetch` needs: mevzuat.gov.tr is behind a WAF and a challenge
 * page returns 200 with no table in it. An empty result is not proof of a
 * problem on its own - some days nothing is updated - but an empty result from
 * a page that has no such tab at all is, and that is the case this separates.
 */
export function looksLikeGuncellenenler(html: string): boolean {
  const $ = cheerio.load(html);
  return $(CONTAINER).length > 0;
}
