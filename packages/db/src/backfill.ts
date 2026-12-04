import { sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { withTenant } from './client.js';

/**
 * A new firm's first morning.
 *
 * Documents and their summaries are global content, produced whether or not
 * any firm follows the source yet - so the last thirty days are already read,
 * classified, summarised and verified. Giving them to a new firm is a matter of
 * pointing drafts at summaries that exist: no model call, no cost, and an inbox
 * with the month's regulations in it instead of a promise about tomorrow.
 *
 * The drafts are marked `origin = 'backfill'`. The inbox shows them; the
 * "N summaries await you" email does not count them.
 */

export const BACKFILL_DAYS = 30;
/** More than a month of any source's relevant output; a ceiling, not a target. */
const MAX_DRAFTS_PER_FIRM = 400;

/** Firms that signed up and have not been given their thirty days. Oldest first. */
export async function firmsAwaitingBackfill(db: Database, limit = 20): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(sql`
    select id from organizations where backfilled_at is null order by created_at limit ${limit}
  `);
  return rows.map((r) => r.id);
}

export interface BackfillResult {
  /** Documents from the firm's sources in the window that had a summary. */
  documents: number;
  /** Drafts written - fewer when the firm already had some of them. */
  created: number;
}

/**
 * Give one firm drafts of the last `days` days, and mark it done.
 *
 * Which summary a draft points at follows the rule the live pipeline uses
 * (`chooseSummary`): the style the firm reads that source in, otherwise the
 * first variant produced. A document with no summary - dropped as irrelevant,
 * or one whose summaries failed verification - is left out, as it would have
 * been had the firm been there.
 *
 * Every created draft is queued for targeting, ids only (red line #9). A new
 * firm has no clients yet, so that pass finds nobody; the re-targeting queued
 * when clients are added is what fills these drafts' lists.
 */
export async function backfillFirm(db: Database, orgId: string, days = BACKFILL_DAYS): Promise<BackfillResult> {
  return withTenant(db, orgId, async (tx) => {
    const candidates = await tx.execute<{ document_id: string; summary_id: string }>(sql`
      select distinct on (doc.id) doc.id as document_id, s.id as summary_id
        from org_sources os
        join sources src    on src.id = os.source_id and src.status = 'active'
        join documents doc  on doc.source_id = os.source_id
        join summaries s    on s.document_id = doc.id and s.body_tr is not null
       where os.org_id = ${orgId}::uuid
         and os.is_enabled
         and coalesce(doc.published_at, doc.observed_at) >= now() - make_interval(days => ${days})
         and not exists (
           select 1 from drafts d where d.org_id = ${orgId}::uuid and d.document_id = doc.id
         )
       order by doc.id, (s.style = os.preferred_style) desc, s.created_at, s.id
       limit ${MAX_DRAFTS_PER_FIRM}
    `);

    let created = 0;
    for (const candidate of candidates) {
      const inserted = await tx.execute<{ id: string }>(sql`
        insert into drafts (org_id, document_id, summary_id, origin)
        values (${orgId}::uuid, ${candidate.document_id}::uuid, ${candidate.summary_id}::uuid, 'backfill')
        on conflict (org_id, document_id) do nothing
        returning id
      `);
      const draftId = inserted[0]?.id;
      if (!draftId) continue;
      created += 1;
      await tx.execute(sql`
        select app.enqueue('fanout', jsonb_build_object('orgId', ${orgId}::text, 'draftId', ${draftId}::text))
      `);
    }

    await tx.execute(sql`
      update organizations set backfilled_at = now() where id = ${orgId}::uuid and backfilled_at is null
    `);

    return { documents: candidates.length, created };
  });
}

/**
 * The firm's drafts that are still open, newest first - what a change to the
 * client list re-targets. Approved drafts are pinned (red line #2) and left out.
 */
export async function openDraftIds(db: Database, orgId: string, limit = 500): Promise<string[]> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`
      select id from drafts
       where org_id = ${orgId}::uuid and status in ('pending_review', 'edited')
       order by created_at desc
       limit ${limit}
    `);
    return rows.map((r) => r.id);
  });
}
