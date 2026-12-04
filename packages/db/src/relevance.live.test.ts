import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { approveDraft } from './approval.js';
import { createDatabase, type Database } from './client.js';
import { discardDraft, listDrafts } from './draft-inbox.js';
import { notificationLines } from './notifications.js';
import {
  decideRelevanceRule,
  listRelevanceRules,
  relevanceSuggestions,
  setRelevanceRuleState,
  type DiscardCategory,
} from './relevance.js';

/**
 * The inbox learns what a firm does not read - and asks before it acts.
 *
 * Through the functions the API calls and the trigger every draft passes, with
 * the three promises that make the feature safe to have: nothing is demoted
 * without a lawyer saying so, a critical instrument is never demoted, and a
 * wrong summary never teaches the inbox to hide a regulation.
 */

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function databaseUrl(): string | undefined {
  if (process.env['DATABASE_URL']) return process.env['DATABASE_URL'];
  try {
    const line = readFileSync(join(repoRoot, '.env'), 'utf8')
      .split(/\r?\n/)
      .find((l) => l.startsWith('DATABASE_URL='));
    return line?.slice('DATABASE_URL='.length).trim() || undefined;
  } catch {
    return undefined;
  }
}

const url = databaseUrl();
const handles = url ? createDatabase({ ownerUrl: url, max: 1 }) : null;

afterAll(async () => {
  await handles?.close();
});

class Rollback extends Error {}

async function inRolledBackTx(body: (tx: Database) => Promise<void>): Promise<void> {
  if (!handles) return;
  try {
    await handles.owner.transaction(async (tx) => {
      await body(tx as unknown as Database);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

interface Firm {
  orgId: string;
  lawyerId: string;
}

async function firm(tx: Database, slug: string): Promise<Firm> {
  const org = await tx.execute<{ id: string }>(sql`
    insert into organizations (slug, dpa_accepted_at) values (${slug}, now()) returning id
  `);
  const orgId = String(org[0]?.id);
  await tx.execute(sql`
    insert into subscriptions (org_id, plan_id, status) select ${orgId}::uuid, id, 'active' from plans where key = 'buro'
  `);
  const user = await tx.execute<{ id: string }>(sql`
    insert into users (id, username, password_hash)
    values (gen_random_uuid(), 'u' || substr(md5(${`probe-${slug}`}), 1, 24), 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk') returning id
  `);
  const lawyerId = String(user[0]?.id);
  await tx.execute(sql`insert into memberships (org_id, user_id, role) values (${orgId}::uuid, ${lawyerId}::uuid, 'lawyer')`);
  return { orgId, lawyerId };
}

async function twoSources(tx: Database): Promise<[string, string]> {
  const rows = await tx.execute<{ id: string }>(sql`select id from sources order by id limit 2`);
  const [a, b] = rows.map((r) => String(r.id));
  if (!a || !b) throw new Error('the catalogue needs two sources for this test');
  return [a, b];
}

let counter = 0;

/** A published instrument, tagged. */
async function publication(
  tx: Database,
  input: { sourceId: string; topics: string[]; urgency?: 'critical' | 'high' | 'normal' | 'info' },
): Promise<{ documentId: string; summaryId: string }> {
  counter += 1;
  const key = `relevance-${counter}-${input.topics.join('-')}`;
  const doc = await tx.execute<{ id: string }>(sql`
    insert into documents (source_id, source_url, title, retrieved_via, content_hash, body_text)
    values (${input.sourceId}::uuid, ${`https://example.test/${key}`}, ${`Deneme ${key}`}, 'structured',
            ${createHash('sha256').update(key).digest('hex')}, 'Deneme metni.')
    returning id
  `);
  const documentId = String(doc[0]?.id);
  await tx.execute(sql`
    insert into document_tags (document_id, audience, topics, urgency, confidence, classifier_version)
    values (${documentId}::uuid, 'both', ${sql.param(input.topics)}::text[], ${input.urgency ?? 'normal'}, 95, 'v1')
  `);
  const summary = await tx.execute<{ id: string }>(sql`
    insert into summaries (document_id, style, audience, prompt_version, model, subject_tr, body_tr)
    values (${documentId}::uuid, 'flash', 'investor', 'v1', 'test', ${`Özet ${key}`}, 'Özet metni.')
    returning id
  `);
  return { documentId, summaryId: String(summary[0]?.id) };
}

/** The draft the pipeline would write for this firm - through the insert trigger. */
async function draftOf(tx: Database, orgId: string, pub: { documentId: string; summaryId: string }): Promise<string> {
  const draft = await tx.execute<{ id: string }>(sql`
    insert into drafts (org_id, document_id, summary_id)
    values (${orgId}::uuid, ${pub.documentId}::uuid, ${pub.summaryId}::uuid)
    returning id
  `);
  return String(draft[0]?.id);
}

async function priorityOf(tx: Database, draftId: string): Promise<{ priority: string; rule: string | null }> {
  const rows = await tx.execute<{ priority: string; demoted_by_rule_id: string | null }>(sql`
    select priority, demoted_by_rule_id from drafts where id = ${draftId}::uuid
  `);
  return { priority: String(rows[0]?.priority), rule: rows[0]?.demoted_by_rule_id ?? null };
}

async function discardSeveral(
  tx: Database,
  f: Firm,
  sourceId: string,
  topics: string[],
  category: DiscardCategory,
  times: number,
): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    const draftId = await draftOf(tx, f.orgId, await publication(tx, { sourceId, topics }));
    const { discarded } = await discardDraft(tx, f.orgId, {
      draftId,
      userId: f.lawyerId,
      reason: 'test',
      category,
    });
    expect(discarded).toBe(true);
  }
}

describe.skipIf(!handles)('the inbox learns from what a firm discards', () => {
  it('suggests from the firm’s own discards, and changes nothing until a lawyer accepts', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, 'probe-relevance-learn');
      const [source] = await twoSources(tx);

      // Waiting before anything is learned: stays exactly as it is.
      const waiting = await draftOf(tx, f.orgId, await publication(tx, { sourceId: source, topics: ['criminal'] }));

      await discardSeveral(tx, f, source, ['criminal'], 'not_relevant_topic', 2);
      expect(await relevanceSuggestions(tx, f.orgId)).toEqual([]);

      await discardSeveral(tx, f, source, ['criminal'], 'not_relevant_topic', 1);
      const suggested = await relevanceSuggestions(tx, f.orgId);
      expect(suggested).toEqual([
        expect.objectContaining({ kind: 'topic', topic: 'criminal', discarded: 3, wouldDemote: 1 }),
      ]);
      // A suggestion is only a suggestion.
      expect(await priorityOf(tx, waiting)).toEqual({ priority: 'normal', rule: null });

      const { ruleId, reprioritised } = await decideRelevanceRule(tx, f.orgId, {
        kind: 'topic',
        topic: 'criminal',
        state: 'active',
        userId: f.lawyerId,
      });
      expect(reprioritised).toBe(1);
      expect(await priorityOf(tx, waiting)).toEqual({ priority: 'low', rule: ruleId });
      // Decided, so not asked again.
      expect(await relevanceSuggestions(tx, f.orgId)).toEqual([]);

      // Born low: the trigger applies the rule to what arrives next.
      const next = await draftOf(tx, f.orgId, await publication(tx, { sourceId: source, topics: ['criminal'] }));
      expect(await priorityOf(tx, next)).toEqual({ priority: 'low', rule: ruleId });

      // Criminal and tax: the firm may well care about the tax.
      const mixed = await draftOf(tx, f.orgId, await publication(tx, { sourceId: source, topics: ['criminal', 'tax'] }));
      expect((await priorityOf(tx, mixed)).priority).toBe('normal');

      // A critical instrument is never demoted, whatever the rules say.
      const critical = await draftOf(
        tx, f.orgId, await publication(tx, { sourceId: source, topics: ['criminal'], urgency: 'critical' }),
      );
      expect((await priorityOf(tx, critical)).priority).toBe('normal');

      // The inbox shows both, and counts only what is not demoted.
      const page = await listDrafts(tx, f.orgId);
      expect(page.pendingTotal).toBe(2);
      expect(page.lowPriorityPending).toBe(2);
      const low = await listDrafts(tx, f.orgId, { priority: 'low' });
      expect(low.drafts.map((d) => d.id).sort()).toEqual([waiting, next].sort());
      expect(low.drafts.every((d) => d.priority === 'low')).toBe(true);

      // The email lists what is not demoted.
      const lines = await notificationLines(tx, f.orgId, 10);
      expect(lines).toHaveLength(2);
      expect(lines[0]?.isCritical).toBe(true);

      const rules = await listRelevanceRules(tx, f.orgId);
      expect(rules).toEqual([expect.objectContaining({ id: ruleId, kind: 'topic', topic: 'criminal', state: 'active', demotedOpen: 2 })]);

      // Switched off: back to normal, and not suggested again.
      const off = await setRelevanceRuleState(tx, f.orgId, { ruleId, state: 'declined', userId: f.lawyerId });
      expect(off).toEqual({ found: true, reprioritised: 2 });
      expect(await priorityOf(tx, waiting)).toEqual({ priority: 'normal', rule: null });
      expect(await relevanceSuggestions(tx, f.orgId)).toEqual([]);

      const audit = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from audit_log
         where org_id = ${f.orgId}::uuid and action = 'org.relevance_rule_changed'
      `);
      expect(audit[0]?.n).toBe(2);
    });
  });

  it('never learns from a wrong summary, a duplicate, or a subject the firm also approved', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, 'probe-relevance-quality');
      const [source] = await twoSources(tx);

      // Three wrong summaries say something about us, not about what the firm reads.
      await discardSeveral(tx, f, source, ['energy'], 'summary_wrong', 3);
      await discardSeveral(tx, f, source, ['energy'], 'duplicate', 3);
      expect(await relevanceSuggestions(tx, f.orgId)).toEqual([]);

      // Three "not our subject" - and one approved in the same month: mixed evidence, no suggestion.
      await discardSeveral(tx, f, source, ['insurance'], 'not_relevant_topic', 3);
      const approved = await draftOf(tx, f.orgId, await publication(tx, { sourceId: source, topics: ['insurance'] }));
      await approveDraft(tx, f.orgId, { draftId: approved, userId: f.lawyerId, expectedRecipientIds: [] });
      expect(await relevanceSuggestions(tx, f.orgId)).toEqual([]);
    });
  });

  it('demotes a source for the firm that chose it, and for no other firm', async () => {
    await inRolledBackTx(async (tx) => {
      const mine = await firm(tx, 'probe-relevance-source-a');
      const theirs = await firm(tx, 'probe-relevance-source-b');
      const [noisy, other] = await twoSources(tx);

      await discardSeveral(tx, mine, noisy, ['banking'], 'not_relevant_source', 3);
      const suggested = await relevanceSuggestions(tx, mine.orgId);
      expect(suggested).toEqual([expect.objectContaining({ kind: 'source', sourceId: noisy, discarded: 3 })]);
      // The other firm discarded nothing and is suggested nothing.
      expect(await relevanceSuggestions(tx, theirs.orgId)).toEqual([]);

      await decideRelevanceRule(tx, mine.orgId, { kind: 'source', sourceId: noisy, state: 'active', userId: mine.lawyerId });

      const pub = await publication(tx, { sourceId: noisy, topics: ['banking'] });
      expect((await priorityOf(tx, await draftOf(tx, mine.orgId, pub))).priority).toBe('low');
      expect((await priorityOf(tx, await draftOf(tx, theirs.orgId, pub))).priority).toBe('normal');

      const elsewhere = await publication(tx, { sourceId: other, topics: ['banking'] });
      expect((await priorityOf(tx, await draftOf(tx, mine.orgId, elsewhere))).priority).toBe('normal');

      // Declining a suggestion is remembered too.
      await discardSeveral(tx, mine, other, ['labour'], 'not_relevant_topic', 3);
      await decideRelevanceRule(tx, mine.orgId, { kind: 'topic', topic: 'labour', state: 'declined', userId: mine.lawyerId });
      expect(await relevanceSuggestions(tx, mine.orgId)).toEqual([]);
      const labour = await draftOf(tx, mine.orgId, await publication(tx, { sourceId: other, topics: ['labour'] }));
      expect((await priorityOf(tx, labour)).priority).toBe('normal');
    });
  });

  it('does not wake a lawyer for what their own rules moved aside', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, 'probe-relevance-notify');
      const [source] = await twoSources(tx);
      // The notification address has to be set: a member has none on file
      // unless they ask for one (2026-09-25), and `app.due_notifications`
      // returns nobody it has no way to write to.
      await tx.execute(sql`
        update notification_preferences
           set cadence = 'immediate', critical_immediately = true,
               notify_email = 'avukat@probe.test'
         where user_id = ${f.lawyerId}::uuid
      `);

      await decideRelevanceRule(tx, f.orgId, { kind: 'source', sourceId: source, state: 'active', userId: f.lawyerId });
      await draftOf(tx, f.orgId, await publication(tx, { sourceId: source, topics: ['tax'] }));

      const due = async () => {
        const rows = await tx.execute<{ org_id: string }>(sql`select org_id from app.due_notifications(now())`);
        return rows.some((r) => r.org_id === f.orgId);
      };
      expect(await due()).toBe(false);

      // Switched back on: the same draft is news again.
      const rules = await listRelevanceRules(tx, f.orgId);
      await setRelevanceRuleState(tx, f.orgId, { ruleId: String(rules[0]?.id), state: 'declined', userId: f.lawyerId });
      expect(await due()).toBe(true);
    });
  });

  it('counts what a suggestion would move with the rules already in force', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, 'probe-relevance-estimate');
      const [source] = await twoSources(tx);
      await decideRelevanceRule(tx, f.orgId, { kind: 'topic', topic: 'tax', state: 'active', userId: f.lawyerId });

      // Criminal and tax: tax is already moved aside, so criminal completes it.
      const mixed = await draftOf(tx, f.orgId, await publication(tx, { sourceId: source, topics: ['criminal', 'tax'] }));
      // Criminal and banking: banking is read, so it stays.
      await draftOf(tx, f.orgId, await publication(tx, { sourceId: source, topics: ['criminal', 'banking'] }));

      await discardSeveral(tx, f, source, ['criminal'], 'not_relevant_topic', 3);
      expect(await relevanceSuggestions(tx, f.orgId)).toEqual([
        expect.objectContaining({ kind: 'topic', topic: 'criminal', wouldDemote: 1 }),
      ]);
      const { reprioritised } = await decideRelevanceRule(tx, f.orgId, {
        kind: 'topic', topic: 'criminal', state: 'active', userId: f.lawyerId,
      });
      expect(reprioritised).toBe(1);
      expect((await priorityOf(tx, mixed)).priority).toBe('low');
    });
  });

  it('refuses a topic outside the closed list, and a source that does not exist', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, 'probe-relevance-invalid');
      await expect(
        decideRelevanceRule(tx, f.orgId, { kind: 'topic', topic: 'astrology', state: 'active', userId: f.lawyerId }),
      ).rejects.toThrow(/konu listesindeki/);
      await expect(
        decideRelevanceRule(tx, f.orgId, {
          kind: 'source',
          sourceId: '00000000-0000-4000-8000-000000000000',
          state: 'active',
          userId: f.lawyerId,
        }),
      ).rejects.toThrow(/Böyle bir kaynak yok/);
    });
  });
});
