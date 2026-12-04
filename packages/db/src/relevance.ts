import { ValidationError, topicSchema } from '@mr/core';
import { sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { withTenant } from './client.js';

/**
 * What a firm does not read, learned from what it discards - and applied only
 * with its say-so.
 *
 * The product suggests; the lawyer decides. A suggestion comes from the firm's
 * own discards ("not our subject", "not a source we need", "too minor") and
 * only when the firm approved nothing like it in the same period. An accepted
 * suggestion is a rule that moves matching drafts to low priority - still in
 * the inbox, left out of the notification email - and a critical instrument is
 * never demoted by any rule (app.demoting_rule).
 *
 * "The summary was wrong" and "a duplicate" are recorded but never counted
 * towards a rule: they say something about us, not about what the firm needs.
 */

export const DISCARD_CATEGORIES = [
  'not_relevant_topic',
  'not_relevant_source',
  'too_minor',
  'summary_wrong',
  'duplicate',
  'other',
] as const;
export type DiscardCategory = (typeof DISCARD_CATEGORIES)[number];

/** How much evidence a suggestion needs, over how long. */
export const SUGGESTION_MIN_DISCARDS = 3;
export const SUGGESTION_WINDOW_DAYS = 30;

export interface RelevanceRule {
  id: string;
  kind: 'topic' | 'source';
  topic: string | null;
  sourceId: string | null;
  sourceNameTr: string | null;
  state: 'active' | 'declined';
  /** Open drafts this rule currently holds in low priority. */
  demotedOpen: number;
  createdAt: Date;
}

export interface RelevanceSuggestion {
  kind: 'topic' | 'source';
  topic: string | null;
  sourceId: string | null;
  sourceNameTr: string | null;
  /** Discards in the window that said "we do not need this". */
  discarded: number;
  /** Open drafts the rule would move to low priority now. */
  wouldDemote: number;
}

export async function listRelevanceRules(db: Database, orgId: string): Promise<RelevanceRule[]> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<Record<string, unknown>>(sql`
      select r.id, r.kind, r.topic, r.source_id, src.name_tr as source_name_tr, r.state, r.created_at,
             (select count(*)::int from drafts d
               where d.org_id = r.org_id and d.demoted_by_rule_id = r.id
                 and d.status in ('pending_review', 'edited')) as demoted_open
        from relevance_rules r
        left join sources src on src.id = r.source_id
       where r.org_id = ${orgId}::uuid
       order by r.state, r.created_at desc
    `);
    return [...rows].map((r) => ({
      id: String(r.id),
      kind: r.kind === 'source' ? 'source' : 'topic',
      topic: (r.topic as string | null) ?? null,
      sourceId: (r.source_id as string | null) ?? null,
      sourceNameTr: (r.source_name_tr as string | null) ?? null,
      state: r.state === 'declined' ? 'declined' : 'active',
      demotedOpen: Number(r.demoted_open ?? 0),
      createdAt: new Date(String(r.created_at)),
    }));
  });
}

/**
 * What the firm's own discards suggest.
 *
 * A topic is suggested when the firm closed at least three drafts that carried
 * it as "not our subject" or "too minor", and approved none that carried it; a
 * source when it closed three from the source as "not a source we need" and
 * approved none from it. Anything the firm has already decided about - an
 * active rule or a declined suggestion - is not suggested again.
 *
 * Read from the drafts themselves, so the window is also retention's: a
 * discarded draft is deleted after thirty days, and its evidence with it.
 */
export async function relevanceSuggestions(db: Database, orgId: string): Promise<RelevanceSuggestion[]> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<Record<string, unknown>>(sql`
      with decided as (
        select d.status::text as status, d.discard_category, doc.source_id,
               coalesce(t.topics, '{}'::text[]) as topics
          from drafts d
          join documents doc on doc.id = d.document_id
          left join document_tags t on t.document_id = d.document_id
         where d.org_id = ${orgId}::uuid
           and (
             (d.status = 'discarded' and d.discarded_at >= now() - make_interval(days => ${SUGGESTION_WINDOW_DAYS}))
             or (d.status in ('approved', 'queued', 'sent') and d.approved_at >= now() - make_interval(days => ${SUGGESTION_WINDOW_DAYS}))
           )
      ),
      topic_evidence as (
        select topic,
               count(*) filter (where status = 'discarded'
                                  and discard_category in ('not_relevant_topic', 'too_minor')) as discarded,
               count(*) filter (where status <> 'discarded') as approved
          from decided, unnest(topics) as topic
         group by topic
      ),
      source_evidence as (
        select source_id,
               count(*) filter (where status = 'discarded' and discard_category = 'not_relevant_source') as discarded,
               count(*) filter (where status <> 'discarded') as approved
          from decided
         group by source_id
      ),
      candidates as (
        select 'topic'::text as kind, topic, null::uuid as source_id, discarded
          from topic_evidence where discarded >= ${SUGGESTION_MIN_DISCARDS} and approved = 0
        union all
        select 'source', null, source_id, discarded
          from source_evidence where discarded >= ${SUGGESTION_MIN_DISCARDS} and approved = 0
      )
      select c.kind, c.topic, c.source_id, src.name_tr as source_name_tr, c.discarded::int as discarded,
             (select count(*)::int from drafts d
                join document_tags t on t.document_id = d.document_id
                join documents doc on doc.id = d.document_id
               where d.org_id = ${orgId}::uuid and d.status in ('pending_review', 'edited')
                 and d.priority = 'normal' and t.urgency <> 'critical'
                 and ((c.kind = 'source' and doc.source_id = c.source_id)
                      -- Every topic covered once this one is added to the rules in force.
                      or (c.kind = 'topic' and cardinality(t.topics) > 0 and t.topics <@ (
                            array[c.topic] || array(select r.topic from relevance_rules r
                                                     where r.org_id = ${orgId}::uuid and r.state = 'active'
                                                       and r.kind = 'topic'))))) as would_demote
        from candidates c
        left join sources src on src.id = c.source_id
       where not exists (
         select 1 from relevance_rules r
          where r.org_id = ${orgId}::uuid and r.kind = c.kind
            and r.topic is not distinct from c.topic and r.source_id is not distinct from c.source_id
       )
       order by c.discarded desc
    `);
    return [...rows].map((r) => ({
      kind: r.kind === 'source' ? 'source' : 'topic',
      topic: (r.topic as string | null) ?? null,
      sourceId: (r.source_id as string | null) ?? null,
      sourceNameTr: (r.source_name_tr as string | null) ?? null,
      discarded: Number(r.discarded ?? 0),
      wouldDemote: Number(r.would_demote ?? 0),
    }));
  });
}

export interface DecideRuleInput {
  kind: 'topic' | 'source';
  topic?: string | undefined;
  sourceId?: string | undefined;
  /** `active`: demote what matches. `declined`: no, and do not ask again. */
  state: 'active' | 'declined';
  userId: string;
}

/**
 * Accept a suggestion, decline one, or switch a rule off (which declines it),
 * then re-decide the priority of every open draft. One transaction: a rule and
 * the inbox it describes cannot disagree.
 */
export async function decideRelevanceRule(
  db: Database,
  orgId: string,
  input: DecideRuleInput,
): Promise<{ ruleId: string; reprioritised: number }> {
  const topic = input.kind === 'topic' ? input.topic ?? null : null;
  const sourceId = input.kind === 'source' ? input.sourceId ?? null : null;
  if (input.kind === 'topic' && !topicSchema.safeParse(topic).success) {
    throw new ValidationError('Konu, konu listesindeki değerlerden biri olmalı.');
  }
  if (input.kind === 'source' && !sourceId) {
    throw new ValidationError('Kaynak belirtilmeli.');
  }

  return withTenant(db, orgId, async (tx) => {
    if (sourceId) {
      const known = await tx.execute(sql`select 1 from sources where id = ${sourceId}::uuid`);
      if (known.length === 0) throw new ValidationError('Böyle bir kaynak yok.');
    }

    const existing = await tx.execute<{ id: string }>(sql`
      select id from relevance_rules
       where org_id = ${orgId}::uuid and kind = ${input.kind}
         and topic is not distinct from ${topic}::text
         and source_id is not distinct from ${sourceId}::uuid
    `);

    let ruleId = existing[0]?.id;
    if (ruleId) {
      await tx.execute(sql`
        update relevance_rules set state = ${input.state}, decided_by_user_id = ${input.userId}::uuid
         where id = ${ruleId}::uuid and org_id = ${orgId}::uuid
      `);
    } else {
      const inserted = await tx.execute<{ id: string }>(sql`
        insert into relevance_rules (org_id, kind, topic, source_id, state, decided_by_user_id)
        values (${orgId}::uuid, ${input.kind}, ${topic}, ${sourceId}::uuid, ${input.state}, ${input.userId}::uuid)
        returning id
      `);
      ruleId = inserted[0]?.id;
    }
    if (!ruleId) throw new Error('relevance rule was not written');

    const changed = await tx.execute<{ n: number }>(sql`select app.reprioritise_open_drafts(${orgId}::uuid) as n`);

    await tx.execute(sql`
      insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
      values (
        ${orgId}::uuid, ${input.userId}::uuid, 'org.relevance_rule_changed', 'relevance_rules', ${ruleId}::uuid,
        ${JSON.stringify({ kind: input.kind, topic, sourceId, state: input.state })}::jsonb
      )
    `);

    return { ruleId, reprioritised: Number(changed[0]?.n ?? 0) };
  });
}

/**
 * Switch a rule on or off by its id - what the settings list does. Off is
 * `declined`, so a switched-off rule is not suggested again.
 */
export async function setRelevanceRuleState(
  db: Database,
  orgId: string,
  input: { ruleId: string; state: 'active' | 'declined'; userId: string },
): Promise<{ found: boolean; reprioritised: number }> {
  return withTenant(db, orgId, async (tx) => {
    const updated = await tx.execute<{ id: string; kind: string; topic: string | null; source_id: string | null }>(sql`
      update relevance_rules set state = ${input.state}, decided_by_user_id = ${input.userId}::uuid
       where id = ${input.ruleId}::uuid and org_id = ${orgId}::uuid
       returning id, kind, topic, source_id
    `);
    const rule = updated[0];
    if (!rule) return { found: false, reprioritised: 0 };

    const changed = await tx.execute<{ n: number }>(sql`select app.reprioritise_open_drafts(${orgId}::uuid) as n`);

    await tx.execute(sql`
      insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
      values (
        ${orgId}::uuid, ${input.userId}::uuid, 'org.relevance_rule_changed', 'relevance_rules', ${rule.id}::uuid,
        ${JSON.stringify({ kind: rule.kind, topic: rule.topic, sourceId: rule.source_id, state: input.state })}::jsonb
      )
    `);

    return { found: true, reprioritised: Number(changed[0]?.n ?? 0) };
  });
}
