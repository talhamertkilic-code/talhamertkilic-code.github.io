import { sql } from 'drizzle-orm';
import { withTenant, type Database } from './client.js';

/**
 * Recording which consolidated instruments changed on a given day.
 *
 * Global content, like `documents`: the Mevzuat Bilgi Sistemi says the same
 * thing to every law firm, so this is written once by the pipeline and read by
 * everyone, and the rows carry no `org_id`.
 *
 * Reading them for a firm is the one exception: each row says whether that firm
 * follows the law, which reads `watched_laws` and therefore needs the tenant in
 * context. The feed and the watch list were unconnected until 2026-09-19.
 */

export interface LegislationUpdateInput {
  mevzuatNo: number;
  mevzuatTur: number;
  tertip: number;
  title: string;
  typeLabel: string | null;
  url: string;
  isPdf: boolean;
  originalGazetteDate: string | null;
  originalGazetteIssue: number | null;
}

export interface RecordedUpdates {
  /** How many rows the institution listed. */
  seen: number;
  /** How many were new to us. The rest were already recorded for that day. */
  inserted: number;
}

/**
 * Write today's list, idempotently.
 *
 * The page is polled every fifteen minutes inside its window, so most passes see
 * exactly what the last one saw. The unique index on (type, number, tertip, day)
 * makes the repeat a no-op rather than a duplicate, and `inserted` is what tells
 * the caller whether anything actually happened - which is the only interesting
 * question after the first pass of the day.
 */
export async function recordLegislationUpdates(
  db: Database,
  sourceId: string,
  updatedOn: string,
  updates: readonly LegislationUpdateInput[],
): Promise<RecordedUpdates> {
  if (updates.length === 0) return { seen: 0, inserted: 0 };

  const rows = await db.execute<{ id: string }>(sql`
    insert into legislation_updates (
      source_id, mevzuat_no, mevzuat_tur, tertip, title, type_label, url, is_pdf,
      original_gazette_date, original_gazette_issue, updated_on
    )
    select
      ${sourceId}::uuid, u.mevzuat_no, u.mevzuat_tur, u.tertip, u.title, u.type_label,
      u.url, u.is_pdf, u.original_gazette_date, u.original_gazette_issue, ${updatedOn}::date
    from jsonb_to_recordset(${JSON.stringify(updates.map(toRow))}::jsonb) as u (
      mevzuat_no integer,
      mevzuat_tur integer,
      tertip integer,
      title text,
      type_label text,
      url text,
      is_pdf boolean,
      original_gazette_date date,
      original_gazette_issue integer
    )
    on conflict (mevzuat_tur, mevzuat_no, tertip, updated_on) do nothing
    returning id
  `);

  return { seen: updates.length, inserted: rows.length };
}

function toRow(update: LegislationUpdateInput): Record<string, unknown> {
  return {
    mevzuat_no: update.mevzuatNo,
    mevzuat_tur: update.mevzuatTur,
    tertip: update.tertip,
    title: update.title,
    type_label: update.typeLabel,
    url: update.url,
    is_pdf: update.isPdf,
    original_gazette_date: update.originalGazetteDate,
    original_gazette_issue: update.originalGazetteIssue,
  };
}

export interface LegislationUpdateRow extends LegislationUpdateInput {
  id: string;
  updatedOn: string;
  observedAt: Date;
  /**
   * The firm follows this law. False for every row when no firm is given -
   * the worker reads this list too, and it follows nothing.
   */
  watched: boolean;
}

/**
 * mevzuat.gov.tr's type codes. Only a Kanun carries a number that means
 * anything to a watch list: `mevzuat_no` on a yönetmelik is that regulation's
 * own number, and matching it against a followed law number would mark
 * "Yönetmelik 6698" as if it were the data protection act.
 */
const MEVZUAT_TUR_KANUN = 1;

/**
 * What changed over a range of days, newest day first.
 *
 * A range rather than a day because of what a lawyer actually does: opening the
 * panel on Monday, the question is what happened since Friday. A single-day
 * endpoint would push that into three round trips and a loop in the browser, and
 * the loop would be written differently on every screen that needed it.
 */
export async function legislationUpdatesBetween(
  db: Database,
  from: string,
  to: string,
  limit = 500,
  /**
   * Whose watch list to read. Given one, every row says whether the firm
   * follows that law - we hold both the list and the feed that says which
   * consolidated text changed today, and leaving them unconnected made the
   * firm scan a hundred rows for the one they asked us to watch.
   */
  orgId?: string,
): Promise<LegislationUpdateRow[]> {
  const query = (tx: Database) =>
    tx.execute<LegislationRow & { watched: boolean }>(sql`
      select l.id, l.mevzuat_no, l.mevzuat_tur, l.tertip, l.title, l.type_label, l.url, l.is_pdf,
             l.original_gazette_date, l.original_gazette_issue, l.updated_on, l.observed_at,
             ${orgId === undefined
               ? sql`false`
               : sql`exists (
                   select 1 from watched_laws w
                    where w.law_number = l.mevzuat_no
                      and w.deleted_at is null
                      and l.mevzuat_tur = ${MEVZUAT_TUR_KANUN}
                 )`} as watched
      from legislation_updates l
      where l.updated_on between ${from}::date and ${to}::date
      order by l.updated_on desc, l.mevzuat_no desc
      limit ${limit}
    `);

  // The watched join reads watched_laws, which row-level security scopes to the
  // tenant in context - so the context has to be set, not passed as a filter.
  const rows = orgId === undefined ? await query(db) : await withTenant(db, orgId, query);
  return [...rows].map(toRow2);
}

/** What changed on a given day, newest instrument first. */
export async function legislationUpdatesOn(
  db: Database,
  updatedOn: string,
): Promise<LegislationUpdateRow[]> {
  const rows = await db.execute<LegislationRow>(sql`
    select id, mevzuat_no, mevzuat_tur, tertip, title, type_label, url, is_pdf,
           original_gazette_date, original_gazette_issue, updated_on, observed_at
    from legislation_updates
    where updated_on = ${updatedOn}::date
    order by mevzuat_no desc
  `);

  return rows.map(toRow2);
}

interface LegislationRow extends Record<string, unknown> {
  id: string;
  mevzuat_no: number;
  mevzuat_tur: number;
  tertip: number;
  title: string;
  type_label: string | null;
  url: string;
  is_pdf: boolean;
  original_gazette_date: string | null;
  original_gazette_issue: number | null;
  updated_on: string;
  observed_at: Date;
}

/** One mapper for both queries, so the two cannot drift apart. */
function toRow2(r: LegislationRow & { watched?: boolean }): LegislationUpdateRow {
  return {
    watched: r.watched === true,
    id: r.id,
    mevzuatNo: r.mevzuat_no,
    mevzuatTur: r.mevzuat_tur,
    tertip: r.tertip,
    title: r.title,
    typeLabel: r.type_label,
    url: r.url,
    isPdf: r.is_pdf,
    originalGazetteDate: r.original_gazette_date,
    originalGazetteIssue: r.original_gazette_issue,
    updatedOn: r.updated_on,
    observedAt: r.observed_at,
  };
}
