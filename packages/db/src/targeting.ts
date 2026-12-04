import { sql } from 'drizzle-orm';
import {
  TRANSLATION_LANGUAGES,
  selectRecipients,
  type DeliverableAudience,
  type License,
  type Sector,
  type SkipReason,
  type TargetDecision,
  type TargetableDocument,
  type TargetableRecipient,
  type Topic,
} from '@mr/core';
import type { Database } from './client.js';
import { withTenant } from './client.js';
import { requestTranslation } from './translations.js';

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
  /** A firm without client delivery (a lapsed one); producing nothing is the normal path. */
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
  sectors: string[];
  licenses: string[];
  language: string;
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
    const draftRows = await tx.execute<{ status: string; document_id: string; summary_id: string }>(sql`
      select status::text as status, document_id, summary_id
      from drafts where id = ${draftId}::uuid and org_id = ${orgId}::uuid
    `);
    const draft = draftRows[0];
    // An approved draft carries a pinned list (red line #2). Recomputing it would
    // change who a lawyer has already agreed to write to.
    if (!draft || (draft.status !== 'pending_review' && draft.status !== 'edited')) {
      return { ...empty, outcome: 'draft_not_open' };
    }

    const inputs = await loadTargetingInputs(tx, orgId, draft.document_id);
    // No classification means no basis for deciding who this concerns. Suggesting
    // everybody would be worse than suggesting nobody.
    if (!inputs) return { ...empty, outcome: 'no_classification' };

    const decisions = selectRecipients(inputs.document, inputs.recipients);

    const matched = decisions.filter((d) => d.matched);
    await writeSuggestions(tx, orgId, draftId, matched);

    // A client who reads English or German is on the list: have their language
    // ready by the time a lawyer opens the draft, rather than when they press
    // approve.
    for (const language of TRANSLATION_LANGUAGES) {
      if (matched.some((d) => inputs.languages.get(d.recipientId) === language)) {
        await requestTranslation(tx, draft.summary_id, { language });
      }
    }

    return {
      outcome: 'suggested',
      considered: decisions.length,
      suggested: matched.length,
      skipped: countSkips(decisions),
    };
  });
}

/**
 * What targeting reads, for one firm and one document: the classifier's tags and
 * every client the firm has not deleted.
 *
 * Shared by fan-out and by the explanation below, so "why was this client not
 * suggested" is answered by the same data and the same function that made the
 * suggestion - not by a second copy of the rule that could drift from the first.
 */
async function loadTargetingInputs(
  tx: Database,
  orgId: string,
  documentId: string,
): Promise<{ document: TargetableDocument; recipients: TargetableRecipient[]; languages: Map<string, string> } | null> {
  const tagRows = await tx.execute<{
    audience: string;
    topics: string[];
    sectors: string[];
    licenses: string[];
  }>(sql`
    select audience, topics, sectors, licenses
    from document_tags where document_id = ${documentId}::uuid
  `);
  const tags = tagRows[0];
  if (!tags) return null;

  // Suppression is resolved here, in SQL, rather than by loading the list and
  // comparing in memory: it is keyed on the address, and the address is exactly
  // what should travel as little as possible.
  const recipientRows = await tx.execute<RecipientRow>(sql`
    select
      r.id,
      r.segments,
      r.topic_interests,
      r.sectors,
      r.licenses,
      r.language,
      (r.opted_out_at is not null) as opted_out,
      exists (
        select 1 from suppression_list s
        where s.org_id = r.org_id and s.email_hash = app.suppression_hash(r.email)
      ) as suppressed
    from recipients r
    -- The org_id condition is not redundant with withTenant: this runs on the
    -- owner connection, where row-level security does not apply, and without it
    -- every firm's clients were considered for every firm's draft (found
    -- 2026-09-13). The database now refuses such a row as well
    -- (20260913170000_same_firm_references).
    where r.org_id = ${orgId}::uuid
      and r.deleted_at is null
  `);

  return {
    document: {
      audience: tags.audience as 'entrepreneur' | 'investor' | 'both' | 'none',
      topics: (tags.topics ?? []) as Topic[],
      sectors: (tags.sectors ?? []) as Sector[],
      licenses: (tags.licenses ?? []) as License[],
    },
    recipients: [...recipientRows].map((r) => ({
      id: r.id,
      segments: (r.segments ?? []) as DeliverableAudience[],
      topicInterests: (r.topic_interests ?? []) as Topic[],
      sectors: (r.sectors ?? []) as Sector[],
      licenses: (r.licenses ?? []) as License[],
      optedOut: r.opted_out,
      suppressed: r.suppressed,
    })),
    languages: new Map([...recipientRows].map((r) => [r.id, String(r.language ?? 'tr')])),
  };
}

/** A client the engine did not propose for a draft, and the gate that left them off. */
export interface NotSuggestedClient {
  recipientId: string;
  email: string;
  segments: string[];
  sectors: string[];
  licenses: string[];
  language: string;
  /** Only the reasons a lawyer may overrule; see `explainNotSuggested`. */
  reason: 'audience_mismatch' | 'topic_mismatch' | 'profile_mismatch';
}

export interface NotSuggestedResult {
  clients: NotSuggestedClient[];
  /**
   * Left off for a reason no lawyer can overrule - they asked to stop, or the
   * address bounced or complained. Counted, not listed: the screen says how many
   * so the arithmetic adds up, and offers no button that would write to them.
   */
  unreachable: number;
}

/**
 * The other half of the list: the firm's clients who are not on this draft, and
 * why.
 *
 * A lawyer who expected a client and does not see them asks "why not?" - and
 * the honest answer is the gate that stopped them, from the same function that
 * decided. "Profili eşleşmedi: belge ödeme kuruluşlarına yönelik" is a reason
 * a lawyer can agree with or overrule; an absence is not.
 *
 * Clients already on the draft in any state - suggested, added or removed by the
 * lawyer - are left out: they have a place on the screen already.
 */
export async function explainNotSuggested(
  db: Database,
  orgId: string,
  draftId: string,
): Promise<NotSuggestedResult> {
  return withTenant(db, orgId, async (tx) => {
    const none: NotSuggestedResult = { clients: [], unreachable: 0 };

    const entitled = await tx.execute<{ allowed: boolean }>(sql`
      select app.org_has_entitlement(${orgId}::uuid, 'client_delivery.enabled') as allowed
    `);
    if (entitled[0]?.allowed !== true) return none;

    const draftRows = await tx.execute<{ document_id: string }>(sql`
      select document_id from drafts where id = ${draftId}::uuid and org_id = ${orgId}::uuid
    `);
    const documentId = draftRows[0]?.document_id;
    if (!documentId) return none;

    const inputs = await loadTargetingInputs(tx, orgId, documentId);
    if (!inputs) return none;

    const onList = await tx.execute<{ recipient_id: string }>(sql`
      select recipient_id from draft_recipients
      where draft_id = ${draftId}::uuid and org_id = ${orgId}::uuid
    `);
    const listed = new Set([...onList].map((r) => r.recipient_id));

    const decisions = selectRecipients(inputs.document, inputs.recipients);
    const skipped = decisions.filter(
      (d): d is Extract<TargetDecision, { matched: false }> => !d.matched && !listed.has(d.recipientId),
    );

    const overrulable = skipped.filter(
      (d) => d.skippedBecause !== 'suppressed' && d.skippedBecause !== 'opted_out',
    );
    if (overrulable.length === 0) {
      return { clients: [], unreachable: skipped.length };
    }

    const details = await tx.execute<Record<string, unknown>>(sql`
      select id, email, segments, sectors, licenses, language
      from recipients
      where org_id = ${orgId}::uuid
        and id = any(${sql.param(overrulable.map((d) => d.recipientId))}::uuid[])
    `);
    const byId = new Map([...details].map((r) => [String(r.id), r]));

    const clients = overrulable.flatMap((d): NotSuggestedClient[] => {
      const r = byId.get(d.recipientId);
      if (!r) return [];
      return [{
        recipientId: d.recipientId,
        email: String(r.email),
        segments: (r.segments as string[]) ?? [],
        sectors: (r.sectors as string[]) ?? [],
        licenses: (r.licenses as string[]) ?? [],
        language: String(r.language ?? 'tr'),
        reason: d.skippedBecause as NotSuggestedClient['reason'],
      }];
    });
    clients.sort((a, b) => a.email.localeCompare(b.email));

    return { clients, unreachable: skipped.length - overrulable.length };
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
          // What makes the explanation specific: "ödeme kuruluşu lisansı" says why
          // this client and not the others, where a topic only says what it is about.
          sectors: decision.matchedSectors,
          licenses: decision.matchedLicenses,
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
