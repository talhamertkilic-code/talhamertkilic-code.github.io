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
      insert into document_law_refs (document_id, law_number, relation, extractor_version)
      values (${documentId}::uuid, ${ref.number}, ${ref.relation}, ${version})
      on conflict (document_id, law_number) do update set relation = excluded.relation, extractor_version = excluded.extractor_version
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
}

export async function listWatchedLaws(db: Database, orgId: string): Promise<WatchedLaw[]> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<Record<string, unknown>>(sql`
      select w.law_number, w.created_at,
             count(d.id)::int as recent_drafts,
             count(d.id) filter (where lr.relation = 'amends')::int as recent_amendments,
             max(d.created_at) as last_seen_at
        from watched_laws w
        left join document_law_refs lr on lr.law_number = w.law_number
        left join drafts d on d.document_id = lr.document_id
                          and d.org_id = w.org_id
                          and d.created_at >= now() - interval '30 days'
       where w.org_id = ${orgId}::uuid
       group by w.law_number, w.created_at
       order by w.law_number
    `);
    return [...rows].map((r) => ({
      lawNumber: Number(r.law_number),
      createdAt: new Date(String(r.created_at)),
      recentDrafts: Number(r.recent_drafts ?? 0),
      recentAmendments: Number(r.recent_amendments ?? 0),
      lastSeenAt: r.last_seen_at ? new Date(String(r.last_seen_at)) : null,
    }));
  });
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
      on conflict (org_id, law_number) do nothing
      returning id
    `);
    const changed = await tx.execute<{ n: number }>(sql`select app.reprioritise_open_drafts(${orgId}::uuid) as n`);
    return { added: inserted.length > 0, reprioritised: Number(changed[0]?.n ?? 0) };
  });
}

/** Stop following a law; the firm's rules apply to its drafts again. */
export async function unwatchLaw(
  db: Database,
  orgId: string,
  input: { lawNumber: number },
): Promise<{ removed: boolean; reprioritised: number }> {
  return withTenant(db, orgId, async (tx) => {
    const deleted = await tx.execute<{ id: string }>(sql`
      delete from watched_laws where org_id = ${orgId}::uuid and law_number = ${input.lawNumber}
      returning id
    `);
    const changed = await tx.execute<{ n: number }>(sql`select app.reprioritise_open_drafts(${orgId}::uuid) as n`);
    return { removed: deleted.length > 0, reprioritised: Number(changed[0]?.n ?? 0) };
  });
}
