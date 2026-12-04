import { sql } from 'drizzle-orm';
import type { DeadlineBasis, DeadlineKind, ExtractedDeadline } from '@mr/core';
import type { Database } from './client.js';
import { withTenant } from './client.js';

/**
 * The compliance calendar's storage.
 *
 * The dates themselves are global content - read once per document by
 * `extractDeadlines` in @mr/core, shared by every firm - and what makes a date a
 * firm's is that the firm has a draft of that document. So the calendar is a
 * join, not a copy: a firm that discards a draft loses its dates, and a better
 * reader improves every firm's calendar at once.
 */

/* -------------------------------------------------------------------------- */
/* Reading documents                                                          */
/* -------------------------------------------------------------------------- */

export interface DocumentToScan {
  id: string;
  bodyText: string;
  /** Istanbul calendar date of publication, `YYYY-MM-DD`; null when unknown. */
  publishedOn: string | null;
}

/** Documents with a text that the current reader has not been through. */
export async function documentsToScan(db: Database, version: string, limit = 200): Promise<DocumentToScan[]> {
  const rows = await db.execute<{ id: string; body_text: string; published_on: string | null }>(sql`
    select id, body_text,
           (published_at at time zone 'Europe/Istanbul')::date::text as published_on
      from documents
     where body_text is not null
       and deadlines_scanned_version is distinct from ${version}
     order by published_at desc nulls last
     limit ${limit}
  `);
  return [...rows].map((r) => ({ id: r.id, bodyText: r.body_text, publishedOn: r.published_on }));
}

/**
 * Replace a document's dates with what the reader found, and mark it read.
 *
 * Replace rather than merge: a better reader may find a date the old one got
 * wrong, and keeping both would put a wrong date beside a right one. Reminders
 * already sent are keyed on the date, not on these rows, so replacing rows does
 * not send them again.
 */
export async function storeDeadlines(
  db: Database,
  documentId: string,
  version: string,
  items: readonly ExtractedDeadline[],
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`delete from document_deadlines where document_id = ${documentId}::uuid`);
    for (const item of items) {
      await tx.execute(sql`
        insert into document_deadlines
          (document_id, kind, due_on, basis, quote, start_offset, end_offset, extractor_version)
        values (
          ${documentId}::uuid, ${item.kind}, ${item.dueOn}::date, ${item.basis},
          ${item.quote.slice(0, 2000)}, ${item.startOffset}, ${item.endOffset}, ${version}
        )
        on conflict (document_id, kind, due_on, start_offset) do nothing
      `);
    }
    await tx.execute(sql`
      update documents set deadlines_scanned_version = ${version} where id = ${documentId}::uuid
    `);
  });
}

export interface KeptDeadlines {
  documentId: string;
  publishedOn: string | null;
  rows: { id: string; kind: DeadlineKind; dueOn: string; quote: string }[];
}

/**
 * Archived documents - text dropped, sentences kept - whose calendar entries an
 * older reader wrote. `documentsToScan` cannot reach them, since it reads the
 * text; these are re-read from the sentences instead (`stillFound` in @mr/core).
 */
export async function keptDeadlinesToReread(db: Database, version: string, limit = 200): Promise<KeptDeadlines[]> {
  const rows = await db.execute<{
    document_id: string;
    published_on: string | null;
    id: string;
    kind: string;
    due_on: string;
    quote: string;
  }>(sql`
    with stale as (
      select d.id, (d.published_at at time zone 'Europe/Istanbul')::date::text as published_on
        from documents d
       where d.body_text is null
         and d.deadlines_scanned_version is distinct from ${version}
         and exists (select 1 from document_deadlines dd where dd.document_id = d.id)
       order by d.id
       limit ${limit}
    )
    select s.id as document_id, s.published_on, dd.id, dd.kind, dd.due_on::text as due_on, dd.quote
      from stale s
      join document_deadlines dd on dd.document_id = s.id
     order by s.id, dd.start_offset, dd.due_on
  `);

  const byDocument = new Map<string, KeptDeadlines>();
  for (const r of rows) {
    const entry = byDocument.get(r.document_id) ?? { documentId: r.document_id, publishedOn: r.published_on, rows: [] };
    entry.rows.push({ id: r.id, kind: r.kind as DeadlineKind, dueOn: r.due_on, quote: r.quote });
    byDocument.set(r.document_id, entry);
  }
  return [...byDocument.values()];
}

/** The entries the newer reader still finds stay, marked as its own; the rest leave the calendar. */
export async function settleKeptDeadlines(
  db: Database,
  documentId: string,
  version: string,
  verdict: { keep: readonly string[]; drop: readonly string[] },
): Promise<void> {
  await db.transaction(async (tx) => {
    if (verdict.drop.length > 0) {
      await tx.execute(sql`
        delete from document_deadlines
         where document_id = ${documentId}::uuid and id = any(${sql.param([...verdict.drop])}::uuid[])
      `);
    }
    if (verdict.keep.length > 0) {
      await tx.execute(sql`
        update document_deadlines set extractor_version = ${version}
         where document_id = ${documentId}::uuid and id = any(${sql.param([...verdict.keep])}::uuid[])
      `);
    }
    await tx.execute(sql`
      update documents set deadlines_scanned_version = ${version} where id = ${documentId}::uuid
    `);
  });
}

/* -------------------------------------------------------------------------- */
/* A firm's calendar                                                          */
/* -------------------------------------------------------------------------- */

export interface CalendarItem {
  documentId: string;
  kind: DeadlineKind;
  dueOn: string;
  basis: DeadlineBasis;
  quote: string;
  documentTitle: string;
  officialRef: string | null;
  sourceNameTr: string;
  /** The draft's subject as it stands - the firm's wording when it has one. */
  subjectTr: string;
  draftId: string;
  draftStatus: string;
  urgency: string | null;
  /** How many clients the draft is addressed to. A count, never a list. */
  recipientCount: number;
}

export interface CalendarRange {
  /** Inclusive, `YYYY-MM-DD`. */
  from: string;
  to: string;
}

export async function listCalendar(db: Database, orgId: string, range: CalendarRange): Promise<CalendarItem[]> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<Record<string, unknown>>(sql`
      select dd.document_id, dd.kind, dd.due_on::text as due_on, dd.basis, dd.quote,
             doc.title as document_title, doc.official_ref, src.name_tr as source_name_tr,
             coalesce(d.subject_tr, s.subject_tr, doc.title) as subject_tr,
             d.id as draft_id, d.status::text as draft_status, t.urgency::text as urgency,
             (
               select count(*)::int from draft_recipients dr
                where dr.draft_id = d.id and dr.org_id = d.org_id
                  and dr.selection <> 'removed_by_lawyer'
             ) as recipient_count
        from drafts d
        join summaries s            on s.id = d.summary_id
        join documents doc          on doc.id = d.document_id
        join sources src            on src.id = doc.source_id
        join document_deadlines dd  on dd.document_id = d.document_id
        left join document_tags t   on t.document_id = d.document_id
       where d.org_id = ${orgId}::uuid
         and d.status <> 'discarded'
         and dd.due_on between ${range.from}::date and ${range.to}::date
       order by dd.due_on, doc.title
    `);

    return [...rows].map((r) => ({
      documentId: String(r.document_id),
      kind: String(r.kind) as DeadlineKind,
      dueOn: String(r.due_on),
      basis: String(r.basis) as DeadlineBasis,
      quote: String(r.quote),
      documentTitle: String(r.document_title),
      officialRef: (r.official_ref as string | null) ?? null,
      sourceNameTr: String(r.source_name_tr),
      subjectTr: String(r.subject_tr),
      draftId: String(r.draft_id),
      draftStatus: String(r.draft_status),
      urgency: (r.urgency as string | null) ?? null,
      recipientCount: Number(r.recipient_count ?? 0),
    }));
  });
}

/* -------------------------------------------------------------------------- */
/* The subscription address                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Set the firm's subscription address, replacing any earlier one.
 *
 * One address per firm, and a new one invalidates the old: the address is the
 * credential, and "I shared it with the wrong person" is fixed by making a new
 * one rather than by hunting for who has it.
 */
export async function setCalendarFeed(
  db: Database,
  orgId: string,
  input: { tokenHash: string; userId: string },
): Promise<{ replaced: boolean }> {
  return withTenant(db, orgId, async (tx) => {
    const previous = await tx.execute<{ org_id: string }>(sql`
      select org_id from calendar_feeds where org_id = ${orgId}::uuid and deleted_at is null
    `);
    await tx.execute(sql`
      insert into calendar_feeds (org_id, token_hash, created_by_user_id)
      values (${orgId}::uuid, ${input.tokenHash}, ${input.userId}::uuid)
      -- One row per firm, so a new subscription revives the old row with a new
      -- token. The previous token stops working in the same statement, which is
      -- what "generate a new address" has to mean.
      on conflict (org_id) do update
        set token_hash = excluded.token_hash,
            created_by_user_id = excluded.created_by_user_id,
            created_at = now(),
            deleted_at = null,
            deleted_by_user_id = null
    `);
    return { replaced: previous.length > 0 };
  });
}

export async function removeCalendarFeed(
  db: Database,
  orgId: string,
  userId: string,
): Promise<{ removed: boolean }> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{ org_id: string }>(sql`
      update calendar_feeds
         set deleted_at = now(), deleted_by_user_id = ${userId}::uuid
       where org_id = ${orgId}::uuid and deleted_at is null
      returning org_id
    `);
    return { removed: rows.length > 0 };
  });
}

/**
 * Whether the firm has an address that works. One whose maker has left the
 * firm, or may no longer make one, does not (20260919210000): the panel then
 * offers a new one rather than showing a subscription that answers 404.
 */
export async function hasCalendarFeed(db: Database, orgId: string): Promise<{ since: Date } | null> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{ created_at: string }>(sql`
      select f.created_at
        from calendar_feeds f
       where f.org_id = ${orgId}::uuid
         and f.deleted_at is null
         and exists (
           select 1 from memberships m
            where m.org_id = f.org_id and m.user_id = f.created_by_user_id
              and m.role in ('owner', 'lawyer')
         )
    `);
    const row = rows[0];
    return row ? { since: new Date(row.created_at) } : null;
  });
}

export interface FeedItem {
  documentId: string;
  kind: DeadlineKind;
  dueOn: string;
  basis: DeadlineBasis;
  quote: string;
  documentTitle: string;
  officialRef: string | null;
  sourceNameTr: string;
  subjectTr: string;
  draftId: string;
}

/**
 * What a calendar app sees at the subscription address.
 *
 * Null when the token names no firm - never issued, or replaced by a newer
 * address - so the caller can answer 404 and the calendar app shows a sync
 * error, rather than a subscription going quietly empty.
 */
export async function calendarFeedItems(
  db: Database,
  tokenHash: string,
  range: CalendarRange,
): Promise<FeedItem[] | null> {
  const known = await db.execute<{ known: boolean }>(sql`select app.calendar_feed_known(${tokenHash}) as known`);
  if (known[0]?.known !== true) return null;

  const rows = await db.execute<Record<string, unknown>>(sql`
    select document_id, kind, due_on::text as due_on, basis, quote, document_title,
           official_ref, source_name_tr, subject_tr, draft_id
      from app.calendar_feed_items(${tokenHash}, ${range.from}::date, ${range.to}::date)
  `);
  return [...rows].map((r) => ({
    documentId: String(r.document_id),
    kind: String(r.kind) as DeadlineKind,
    dueOn: String(r.due_on),
    basis: String(r.basis) as DeadlineBasis,
    quote: String(r.quote),
    documentTitle: String(r.document_title),
    officialRef: (r.official_ref as string | null) ?? null,
    sourceNameTr: String(r.source_name_tr),
    subjectTr: String(r.subject_tr),
    draftId: String(r.draft_id),
  }));
}

/* -------------------------------------------------------------------------- */
/* Reminders                                                                  */
/* -------------------------------------------------------------------------- */

export interface DueReminder {
  userId: string;
  orgId: string;
  email: string;
  documentId: string;
  kind: DeadlineKind;
  dueOn: string;
  daysBefore: 7 | 1;
  basis: DeadlineBasis;
  documentTitle: string;
  officialRef: string | null;
  sourceNameTr: string;
  subjectTr: string;
  draftId: string;
  recipientCount: number;
}

/** Who is due a reminder on `today` (Istanbul date). Owner connection: the question crosses firms. */
export async function dueDeadlineReminders(db: Database, today: string): Promise<DueReminder[]> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    select user_id, org_id, email, document_id, kind, due_on::text as due_on, days_before, basis,
           document_title, official_ref, source_name_tr, subject_tr, draft_id, recipient_count
      from app.due_deadline_reminders(${today}::date)
  `);
  return [...rows].map((r) => ({
    userId: String(r.user_id),
    orgId: String(r.org_id),
    email: String(r.email),
    documentId: String(r.document_id),
    kind: String(r.kind) as DeadlineKind,
    dueOn: String(r.due_on),
    daysBefore: Number(r.days_before) === 1 ? 1 : 7,
    basis: String(r.basis) as DeadlineBasis,
    documentTitle: String(r.document_title),
    officialRef: (r.official_ref as string | null) ?? null,
    sourceNameTr: String(r.source_name_tr),
    subjectTr: String(r.subject_tr),
    draftId: String(r.draft_id),
    recipientCount: Number(r.recipient_count ?? 0),
  }));
}

/** Record reminders as sent - after a send, and after a permanent failure, so neither repeats. */
export async function recordDeadlineReminders(
  db: Database,
  orgId: string,
  reminders: readonly Pick<DueReminder, 'userId' | 'documentId' | 'kind' | 'dueOn' | 'daysBefore'>[],
): Promise<void> {
  if (reminders.length === 0) return;
  await withTenant(db, orgId, async (tx) => {
    for (const r of reminders) {
      await tx.execute(sql`
        insert into deadline_reminders (user_id, org_id, document_id, kind, due_on, days_before)
        values (${r.userId}::uuid, ${orgId}::uuid, ${r.documentId}::uuid, ${r.kind}, ${r.dueOn}::date, ${r.daysBefore})
        on conflict do nothing
      `);
    }
  });
}
