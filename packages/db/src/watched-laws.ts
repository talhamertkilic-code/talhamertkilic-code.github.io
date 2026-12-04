import type { LawReference } from '@mr/core';
import { ValidationError, isLawNumber } from '@mr/core';
import { sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { withTenant } from './client.js';

/**
 * The laws a firm follows, and which documents cite them.
 *
 * The references are global content, read once per document by rule
 * (`extractLawReferences`); the list is the firm's. A document citing a law on
 * the list is never moved aside by a relevance rule (`app.demoting_rule`), so
 * following a law is also the way to say "whatever else I told you to hide,
 * not this".
 */

/* -------------------------------------------------------------------------- */
/* Reading documents - the worker, on the owner connection                    */
/* -------------------------------------------------------------------------- */

export interface DocumentToRead {
  id: string;
  bodyText: string;
}

/** Documents the current reader has not been through. */
export async function documentsToScanForLaws(db: Database, version: string, limit = 200): Promise<DocumentToRead[]> {
  const rows = await db.execute<{ id: string; body_text: string }>(sql`
    select id, body_text from documents
     where body_text is not null
       and law_refs_scanned_version is distinct from ${version}
     order by published_at desc nulls last
     limit ${limit}
  `);
  return [...rows].map((r) => ({ id: r.id, bodyText: r.body_text }));
}

/**
 * Replace a document's references with what the reader found, bring back to
 * normal priority any open draft of it that a firm's rule had demoted although
 * the firm follows a law it cites, and mark the document read.
 *
 * No transaction: it runs inside the pipeline's own writes, and the order does
 * the work instead - the document is marked read last, so a crash half way
 * leaves it for the next hourly pass to read again, and every step before that
 * is safe to repeat.
 */
export async function storeLawRefs(
  db: Database,
  documentId: string,
  version: string,
  refs: readonly LawReference[],
): Promise<{ restored: number }> {
  await db.execute(sql`delete from document_law_refs where document_id = ${documentId}::uuid`);
  for (const ref of refs) {
    await db.execute(sql`
      insert into document_law_refs (document_id, law_number, relation, extractor_version, name_tr)
      values (${documentId}::uuid, ${ref.number}, ${ref.relation}, ${version}, ${ref.nameTr})
      on conflict (document_id, law_number) do update set
        relation = excluded.relation,
        extractor_version = excluded.extractor_version,
        -- A later reading that found no name does not erase the one we had.
        name_tr = coalesce(excluded.name_tr, document_law_refs.name_tr)
    `);
  }

  const restored = refs.length === 0
    ? []
    : await db.execute<{ id: string }>(sql`
        update drafts d set priority = 'normal', demoted_by_rule_id = null
         where d.document_id = ${documentId}::uuid
           and d.status in ('pending_review', 'edited')
           and d.priority = 'low'
           and exists (
             select 1 from watched_laws w
               join document_law_refs lr on lr.law_number = w.law_number
              where w.org_id = d.org_id and lr.document_id = d.document_id
                and w.deleted_at is null
           )
        returning d.id
      `);

  await db.execute(sql`update documents set law_refs_scanned_version = ${version} where id = ${documentId}::uuid`);
  return { restored: [...restored].length };
}

/* -------------------------------------------------------------------------- */
/* The firm's list - the API, as mr_app inside the tenant                     */
/* -------------------------------------------------------------------------- */

export interface WatchedLaw {
  lawNumber: number;
  createdAt: Date;
  /** The firm's drafts citing it in the last thirty days. */
  recentDrafts: number;
  /** Of those, the ones that amend it. */
  recentAmendments: number;
  /** The newest of them, for "last seen". */
  lastSeenAt: Date | null;
  /**
   * The law's name as the documents cite it, or null if no citation has named
   * it yet. The catalogue in `@mr/core` is preferred over this when it has an
   * entry; this covers the thousands of laws it does not.
   */
  observedNameTr: string | null;
  /** Times its consolidated text changed in the last thirty days (mevzuat.gov.tr). */
  recentConsolidations: number;
  /** The last day its consolidated text changed, ever. */
  lastConsolidatedOn: string | null;
}

export async function listWatchedLaws(db: Database, orgId: string): Promise<WatchedLaw[]> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<Record<string, unknown>>(sql`
      select w.law_number, w.created_at,
             count(d.id)::int as recent_drafts,
             count(d.id) filter (where lr.relation = 'amends')::int as recent_amendments,
             max(d.created_at) as last_seen_at,
             -- The name as the documents write it: whichever spelling the most
             -- of them used. Read from the citations rather than from a list we
             -- keep, so it is never the wrong law's name.
             (select n.name_tr
                from document_law_refs n
               where n.law_number = w.law_number and n.name_tr is not null
               group by n.name_tr
               order by count(*) desc, n.name_tr
               limit 1) as observed_name_tr,
             -- The other half of the promise: not the instrument that amends
             -- the law, but the law whose consolidated text now reads
             -- differently. Only mevzuat_tur = 1 is a Kanun; a regulation
             -- numbered 6102 is not the Turkish Commercial Code.
             (select count(*)::int
                from legislation_updates lu
               where lu.mevzuat_tur = 1 and lu.mevzuat_no = w.law_number
                 and lu.updated_on >= current_date - 30) as recent_consolidations,
             (select max(lu.updated_on)
                from legislation_updates lu
               where lu.mevzuat_tur = 1 and lu.mevzuat_no = w.law_number) as last_consolidated_on
        from watched_laws w
        left join document_law_refs lr on lr.law_number = w.law_number
        left join drafts d on d.document_id = lr.document_id
                          and d.org_id = w.org_id
                          and d.created_at >= now() - interval '30 days'
       where w.org_id = ${orgId}::uuid and w.deleted_at is null
       group by w.law_number, w.created_at
       order by w.law_number
    `);
    return [...rows].map((r) => ({
      lawNumber: Number(r.law_number),
      createdAt: new Date(String(r.created_at)),
      recentDrafts: Number(r.recent_drafts ?? 0),
      recentAmendments: Number(r.recent_amendments ?? 0),
      lastSeenAt: r.last_seen_at ? new Date(String(r.last_seen_at)) : null,
      observedNameTr: r.observed_name_tr === null || r.observed_name_tr === undefined
        ? null
        : String(r.observed_name_tr),
      recentConsolidations: Number(r.recent_consolidations ?? 0),
      lastConsolidatedOn: r.last_consolidated_on === null || r.last_consolidated_on === undefined
        ? null
        : String(r.last_consolidated_on),
    }));
  });
}

/**
 * Who changed the list, and how.
 *
 * Adding recorded the actor on the row; removing deleted the row and with it
 * every trace that the firm had ever followed that law - so "why did nobody see
 * the amendment to 6102?" had no answer three months later. The audit log is
 * where this project keeps answers to that question.
 *
 * `subject_id` stays null: a law number is not a row id, and inventing a uuid
 * for it would make the column lie. The number is in the metadata, where it is.
 */
async function recordWatchChange(
  tx: Database,
  orgId: string,
  userId: string,
  lawNumber: number,
  change: 'added' | 'removed',
): Promise<void> {
  await tx.execute(sql`
    insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
    values (${orgId}::uuid, ${userId}::uuid, 'org.watched_laws_changed', 'watched_laws', null,
            ${JSON.stringify({ lawNumber, change })}::jsonb)
  `);
}

/** Follow a law; open drafts citing it come back from low priority at once. */
export async function watchLaw(
  db: Database,
  orgId: string,
  input: { lawNumber: number; userId: string },
): Promise<{ added: boolean; reprioritised: number }> {
  if (!isLawNumber(input.lawNumber)) throw new ValidationError('Kanun numarası 1 ile 9999 arasında olmalı.');
  return withTenant(db, orgId, async (tx) => {
    const inserted = await tx.execute<{ id: string }>(sql`
      insert into watched_laws (org_id, law_number, created_by_user_id)
      values (${orgId}::uuid, ${input.lawNumber}, ${input.userId}::uuid)
      -- Following a law again revives the row rather than inserting a second
      -- one: (org_id, law_number) is unique, and the history of having followed
      -- it before is worth more than a clean insert.
      on conflict (org_id, law_number) do update
        set deleted_at = null,
            deleted_by_user_id = null,
            created_by_user_id = excluded.created_by_user_id
        where watched_laws.deleted_at is not null
      returning id
    `);
    if (inserted.length > 0) await recordWatchChange(tx, orgId, input.userId, input.lawNumber, 'added');
    const changed = await tx.execute<{ n: number }>(sql`select app.reprioritise_open_drafts(${orgId}::uuid) as n`);
    return { added: inserted.length > 0, reprioritised: Number(changed[0]?.n ?? 0) };
  });
}

/** Stop following a law; the firm's rules apply to its drafts again. */
export async function unwatchLaw(
  db: Database,
  orgId: string,
  input: { lawNumber: number; userId: string },
): Promise<{ removed: boolean; reprioritised: number }> {
  return withTenant(db, orgId, async (tx) => {
    const deleted = await tx.execute<{ id: string }>(sql`
      update watched_laws
         set deleted_at = now(), deleted_by_user_id = ${input.userId}::uuid
       where org_id = ${orgId}::uuid and law_number = ${input.lawNumber}
         and deleted_at is null
      returning id
    `);
    if (deleted.length > 0) await recordWatchChange(tx, orgId, input.userId, input.lawNumber, 'removed');
    const changed = await tx.execute<{ n: number }>(sql`select app.reprioritise_open_drafts(${orgId}::uuid) as n`);
    return { removed: deleted.length > 0, reprioritised: Number(changed[0]?.n ?? 0) };
  });
}

/**
 * A law a firm follows whose consolidated text has changed, and nobody has been
 * told yet.
 *
 * The watch list's missing half. Following a law already raises the priority of
 * any draft citing it; this is the other event, and the more important one for
 * a firm following 6102 or 6698 - mevzuat.gov.tr republishing the law itself,
 * which is not a Gazette item we crawl into a draft.
 */
export interface DueWatchedLawNotice {
  userId: string;
  orgId: string;
  /** The address the member gave us for notifications. Never their identity. */
  email: string;
  lawNumber: number;
  /** As the documents cite it, or null when nothing has named it yet. */
  lawNameTr: string | null;
  /** `YYYY-MM-DD`: the day the consolidated text changed. */
  updatedOn: string;
  /** The instrument's title at mevzuat.gov.tr. */
  title: string;
  /** The citable URL of the consolidated text. */
  url: string;
}

export async function dueWatchedLawNotices(
  db: Database,
  options: { withinDays?: number } = {},
): Promise<DueWatchedLawNotice[]> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    select user_id, org_id, email, law_number, law_name_tr, updated_on::text as updated_on, title, url
      from app.due_watched_law_notices(${options.withinDays ?? 7})
  `);

  return [...rows].map((r) => ({
    userId: String(r.user_id),
    orgId: String(r.org_id),
    email: String(r.email),
    lawNumber: Number(r.law_number),
    lawNameTr: r.law_name_tr === null || r.law_name_tr === undefined ? null : String(r.law_name_tr),
    updatedOn: String(r.updated_on),
    title: String(r.title),
    url: String(r.url),
  }));
}

/**
 * Record notices as sent - after a send, and after a permanent failure, so
 * neither repeats.
 *
 * The same rule `recordDeadlineReminders` follows, and for the same reason: a
 * notification that failed for a reason another attempt will not fix is one the
 * firm should be told about through the alert channel, not one they should
 * receive four times an hour.
 */
export async function recordWatchedLawNotices(
  db: Database,
  orgId: string,
  notices: readonly Pick<DueWatchedLawNotice, 'userId' | 'lawNumber' | 'updatedOn'>[],
): Promise<void> {
  if (notices.length === 0) return;
  await withTenant(db, orgId, async (tx) => {
    for (const notice of notices) {
      await tx.execute(sql`
        insert into watched_law_notices (user_id, org_id, law_number, updated_on)
        values (${notice.userId}::uuid, ${orgId}::uuid, ${notice.lawNumber}, ${notice.updatedOn}::date)
        on conflict do nothing
      `);
    }
  });
}
