import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAW_REF_EXTRACTOR_VERSION, extractLawReferences } from '@mr/core';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createDatabase, type Database } from './client.js';
import { listDrafts } from './draft-inbox.js';
import { decideRelevanceRule } from './relevance.js';
import { listWatchedLaws, storeLawRefs, unwatchLaw, watchLaw } from './watched-laws.js';

/**
 * The laws a firm follows come forward, whatever its rules move aside - and
 * only for the firm that follows them.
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

async function firm(tx: Database, slug: string): Promise<{ orgId: string; lawyerId: string }> {
  const org = await tx.execute<{ id: string }>(sql`insert into organizations (slug, dpa_accepted_at) values (${slug}, now()) returning id`);
  const orgId = String(org[0]?.id);
  await tx.execute(sql`insert into subscriptions (org_id, plan_id, status) select ${orgId}::uuid, id, 'active' from plans where key = 'buro'`);
  const user = await tx.execute<{ id: string }>(sql`
    insert into users (id, auth_subject, email) values (gen_random_uuid(), ${`probe-${slug}`}, ${`avukat-${slug}@probe.test`}) returning id
  `);
  const lawyerId = String(user[0]?.id);
  await tx.execute(sql`insert into memberships (org_id, user_id, role) values (${orgId}::uuid, ${lawyerId}::uuid, 'lawyer')`);
  return { orgId, lawyerId };
}

let counter = 0;

/** A stored document, read for law references the way the pipeline reads it. */
async function publication(tx: Database, body: string, read = true): Promise<{ documentId: string; summaryId: string }> {
  counter += 1;
  const key = `watched-${counter}`;
  const source = await tx.execute<{ id: string }>(sql`select id from sources order by id limit 1`);
  const doc = await tx.execute<{ id: string }>(sql`
    insert into documents (source_id, source_url, title, retrieved_via, content_hash, body_text)
    values (${String(source[0]?.id)}::uuid, ${`https://example.test/${key}`}, ${`Deneme ${key}`}, 'structured',
            ${createHash('sha256').update(key).digest('hex')}, ${body})
    returning id
  `);
  const documentId = String(doc[0]?.id);
  await tx.execute(sql`
    insert into document_tags (document_id, audience, topics, urgency, confidence, classifier_version)
    values (${documentId}::uuid, 'both', array['data_protection'], 'normal', 95, 'v1')
  `);
  const summary = await tx.execute<{ id: string }>(sql`
    insert into summaries (document_id, style, audience, prompt_version, model, subject_tr, body_tr)
    values (${documentId}::uuid, 'flash', 'investor', 'v1', 'test', ${`Özet ${key}`}, 'Özet.') returning id
  `);
  if (read) await storeLawRefs(tx, documentId, LAW_REF_EXTRACTOR_VERSION, extractLawReferences(body));
  return { documentId, summaryId: String(summary[0]?.id) };
}

async function draftOf(tx: Database, orgId: string, pub: { documentId: string; summaryId: string }): Promise<string> {
  const draft = await tx.execute<{ id: string }>(sql`
    insert into drafts (org_id, document_id, summary_id) values (${orgId}::uuid, ${pub.documentId}::uuid, ${pub.summaryId}::uuid) returning id
  `);
  return String(draft[0]?.id);
}

async function priorityOf(tx: Database, draftId: string): Promise<string> {
  const rows = await tx.execute<{ priority: string }>(sql`select priority from drafts where id = ${draftId}::uuid`);
  return String(rows[0]?.priority);
}

const KVKK = 'Bu Yönetmelik, 6698 sayılı Kişisel Verilerin Korunması Kanununun 22 nci maddesine dayanılarak hazırlanmıştır.';
const AMENDS_TTK = '6102 sayılı Türk Ticaret Kanununun 376 ncı maddesi aşağıdaki şekilde değiştirilmiştir.';

describe.skipIf(!handles)('the watch list', () => {
  it('brings forward what the firm’s own rules would move aside', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, 'probe-watch-rules');
      await decideRelevanceRule(tx, f.orgId, { kind: 'topic', topic: 'data_protection', state: 'active', userId: f.lawyerId });

      const before = await draftOf(tx, f.orgId, await publication(tx, KVKK));
      expect(await priorityOf(tx, before)).toBe('low');

      // Following the law brings the open draft back at once.
      const watched = await watchLaw(tx, f.orgId, { lawNumber: 6698, userId: f.lawyerId });
      expect(watched).toEqual({ added: true, reprioritised: 1 });
      expect(await priorityOf(tx, before)).toBe('normal');

      // And the next one is born in front.
      const next = await draftOf(tx, f.orgId, await publication(tx, KVKK));
      expect(await priorityOf(tx, next)).toBe('normal');

      // One that cites nothing followed is still the rules' to move.
      const other = await draftOf(tx, f.orgId, await publication(tx, 'Bu Yönetmelik yayımı tarihinde yürürlüğe girer.'));
      expect(await priorityOf(tx, other)).toBe('low');

      // Stop following: the rules apply again.
      expect(await unwatchLaw(tx, f.orgId, { lawNumber: 6698, userId: f.lawyerId })).toEqual({ removed: true, reprioritised: 2 });
      expect(await priorityOf(tx, before)).toBe('low');
    });
  });

  it('brings a draft forward when its document is read after the draft was made', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, 'probe-watch-late');
      await decideRelevanceRule(tx, f.orgId, { kind: 'topic', topic: 'data_protection', state: 'active', userId: f.lawyerId });
      await watchLaw(tx, f.orgId, { lawNumber: 6698, userId: f.lawyerId });

      const pub = await publication(tx, KVKK, false);
      const draft = await draftOf(tx, f.orgId, pub);
      expect(await priorityOf(tx, draft)).toBe('low');

      const result = await storeLawRefs(tx, pub.documentId, LAW_REF_EXTRACTOR_VERSION, extractLawReferences(KVKK));
      expect(result.restored).toBe(1);
      expect(await priorityOf(tx, draft)).toBe('normal');

      const marked = await tx.execute<{ v: string }>(sql`select law_refs_scanned_version as v from documents where id = ${pub.documentId}::uuid`);
      expect(marked[0]?.v).toBe(LAW_REF_EXTRACTOR_VERSION);
    });
  });

  it('shows the inbox which drafts touch a followed law, and counts them per law', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, 'probe-watch-inbox');
      await watchLaw(tx, f.orgId, { lawNumber: 6102, userId: f.lawyerId });
      await watchLaw(tx, f.orgId, { lawNumber: 6698, userId: f.lawyerId });

      const amending = await draftOf(tx, f.orgId, await publication(tx, AMENDS_TTK));
      const citing = await draftOf(tx, f.orgId, await publication(tx, KVKK));
      await draftOf(tx, f.orgId, await publication(tx, 'Bu Tebliğ yayımı tarihinde yürürlüğe girer.'));

      const page = await listDrafts(tx, f.orgId, { limit: 50 });
      const byId = new Map(page.drafts.map((d) => [d.id, d.watchedLaws]));
      expect(byId.get(amending)).toEqual([6102]);
      expect(byId.get(citing)).toEqual([6698]);

      const only = await listDrafts(tx, f.orgId, { watchedOnly: true });
      expect(only.drafts.map((d) => d.id).sort()).toEqual([amending, citing].sort());

      const list = await listWatchedLaws(tx, f.orgId);
      expect(list.map((l) => [l.lawNumber, l.recentDrafts, l.recentAmendments])).toEqual([
        [6102, 1, 1],
        [6698, 1, 0],
      ]);
    });
  });

  it('is the firm’s own: another firm following a law changes nothing here', async () => {
    await inRolledBackTx(async (tx) => {
      const mine = await firm(tx, 'probe-watch-a');
      const theirs = await firm(tx, 'probe-watch-b');
      await decideRelevanceRule(tx, mine.orgId, { kind: 'topic', topic: 'data_protection', state: 'active', userId: mine.lawyerId });
      await watchLaw(tx, theirs.orgId, { lawNumber: 6698, userId: theirs.lawyerId });

      const pub = await publication(tx, KVKK);
      expect(await priorityOf(tx, await draftOf(tx, mine.orgId, pub))).toBe('low');
      expect((await listDrafts(tx, mine.orgId)).drafts.every((d) => d.watchedLaws.length === 0)).toBe(true);
    });
  });

  it('refuses a number that is not a law’s', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, 'probe-watch-refuse');
      await expect(watchLaw(tx, f.orgId, { lawNumber: 31676, userId: f.lawyerId })).rejects.toThrow(/1 ile 9999/);
      // A second add of the same law is not an error, and not a second row.
      expect((await watchLaw(tx, f.orgId, { lawNumber: 6698, userId: f.lawyerId })).added).toBe(true);
      expect((await watchLaw(tx, f.orgId, { lawNumber: 6698, userId: f.lawyerId })).added).toBe(false);
    });
  });
});
