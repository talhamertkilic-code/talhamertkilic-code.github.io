import { sql } from 'drizzle-orm';
import {
  selectRecipients,
  type DeliverableAudience,
  type SkipReason,
  type TargetDecision,
  type Topic,
} from '@mr/core';
import type { Database } from './client.js';
import { withTenant } from './client.js';

/**
 * Fan-out: turning a draft into a suggested recipient list.
 *
 * All the deciding happens in `selectRecipients`, which is pure and lives in
 * @mr/core. This module does the part that needs a database - reading the firm's
 * clients, writing the suggestions back - and nothing else. Keeping the two
 * apart is what lets the rule that matters most (an investor circular never
 * reaching an entrepreneur-only client) be covered by a unit test rather than by
 * an integration suite somebody eventually stops running.
 */

export type FanoutOutcome =
  | 'suggested'
  /** Solo firms have no client list; producing nothing is the normal path. */
  | 'not_entitled'
  /** An approved draft's list is pinned and must not be recomputed. */
  | 'draft_not_open'
  | 'no_classification';

export interface FanoutResult {
  outcome: FanoutOutcome;
  considered: number;
  suggested: number;
  /** How many people each gate excluded, for the operator view. */
  skipped: Partial<Record<SkipReason, number>>;
}

interface RecipientRow extends Record<string, unknown> {
  id: string;
  segments: string[];
  topic_interests: string[];
  opted_out: boolean;
  suppressed: boolean;
}

export async function runFanout(
  db: Database,
  orgId: string,
  draftId: string,
): Promise<FanoutResult> {
  return withTenant(db, orgId, async (tx) => {
    const empty: FanoutResult = { outcome: 'not_entitled', considered: 0, suggested: 0, skipped: {} };

    const entitled = await tx.execute<{ allowed: boolean }>(sql`
      select app.org_has_entitlement(${orgId}::uuid, 'client_delivery.enabled') as allowed
    `);
    if (entitled[0]?.allowed !== true) return empty;

    // orgId and draftId arrive together on the queue, and this is what makes a
    // mismatched pair a no-op rather than a cross-tenant write: fan-out runs on
    // the owner connection, where row-level security does not apply.
    const draftRows = await tx.execute<{ status: string; document_id: string }>(sql`
      select status::text as status, document_id
      from drafts where id = ${draftId}::uuid and org_id = ${orgId}::uuid
    `);
    const draft = draftRows[0];
    // An approved draft carries a pinned list (red line #2). Recomputing it would
    // change who a lawyer has already agreed to write to.
    if (!draft || (draft.status !== 'pending_review' && draft.status !== 'edited')) {
      return { ...empty, outcome: 'draft_not_open' };
    }

    const tagRows = await tx.execute<{ audience: string; topics: string[] }>(sql`
      select audience, topics from document_tags where document_id = ${draft.document_id}::uuid
    `);
    const tags = tagRows[0];
    // No classification means no basis for deciding who this concerns. Suggesting
    // everybody would be worse than suggesting nobody.
    if (!tags) return { ...empty, outcome: 'no_classification' };

    // Suppression is resolved here, in SQL, rather than by loading the list and
    // comparing in memory: it is keyed on the address, and the address is exactly
    // what should travel as little as possible.
    const recipientRows = await tx.execute<RecipientRow>(sql`
      select
        r.id,
        r.segments,
        r.topic_interests,
        (r.opted_out_at is not null) as opted_out,
        exists (
          select 1 from suppression_list s
          where s.org_id = r.org_id and s.email = r.email
        ) as suppressed
      from recipients r
      where r.deleted_at is null
    `);

    const decisions = selectRecipients(
      {
        audience: tags.audience as 'entrepreneur' | 'investor' | 'both' | 'none',
        topics: (tags.topics ?? []) as Topic[],
      },
      [...recipientRows].map((r) => ({
        id: r.id,
        segments: (r.segments ?? []) as DeliverableAudience[],
        topicInterests: (r.topic_interests ?? []) as Topic[],
        optedOut: r.opted_out,
        suppressed: r.suppressed,
      })),
    );

    const matched = decisions.filter((d) => d.matched);
    await writeSuggestions(tx, orgId, draftId, matched);

    return {
      outcome: 'suggested',
      considered: decisions.length,
      suggested: matched.length,
      skipped: countSkips(decisions),
    };
  });
}

/**
 * Write the suggestions, without touching what the lawyer decided.
 *
 * Only `suggested` rows are ours to manage. `added_by_lawyer` and
 * `removed_by_lawyer` are records of a human decision, and re-running fan-out -
 * which happens whenever a draft is still open - must never overwrite them. The
 * whole value of those two states is that they survive the machine changing its
 * mind.
 */
async function writeSuggestions(
  tx: Database,
  orgId: string,
  draftId: string,
  matched: readonly Extract<TargetDecision, { matched: true }>[],
): Promise<void> {
  const ids = matched.map((d) => d.recipientId);

  // Suggestions that no longer hold are withdrawn; a lawyer's decision is not.
  await tx.execute(sql`
    delete from draft_recipients
    where draft_id = ${draftId}::uuid
      and org_id = ${orgId}::uuid
      and selection = 'suggested'
      and not (recipient_id = any(${sql.param(ids)}::uuid[]))
  `);

  for (const decision of matched) {
    await tx.execute(sql`
      insert into draft_recipients (org_id, draft_id, recipient_id, selection, match_reason)
      values (
        ${orgId}::uuid, ${draftId}::uuid, ${decision.recipientId}::uuid, 'suggested',
        ${JSON.stringify({
          segments: decision.matchedSegments,
          topics: decision.matchedTopics,
        })}::jsonb
      )
      on conflict (draft_id, recipient_id) do update
        -- Refresh the explanation, never the lawyer's choice.
        set match_reason = excluded.match_reason
    `);
  }
}

function countSkips(decisions: readonly TargetDecision[]): Partial<Record<SkipReason, number>> {
  const counts: Partial<Record<SkipReason, number>> = {};
  for (const d of decisions) {
    if (d.matched) continue;
    counts[d.skippedBecause] = (counts[d.skippedBecause] ?? 0) + 1;
  }
  return counts;
}
