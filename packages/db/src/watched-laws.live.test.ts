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
import {
  dueWatchedLawNotices,
  listWatchedLaws,
  recordWatchedLawNotices,
  storeLawRefs,
  unwatchLaw,
  watchLaw,
} from './watched-laws.js';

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
    insert into users (id, username, password_hash) values (gen_random_uuid(), 'u' || substr(md5(${`probe-${slug}`}), 1, 24), 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk') returning id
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

/**
 * The email that says a followed law has been amended, tried against the
 * database.
 *
 * Everything deciding who is owed what is one SQL function, and each of its
 * predicates is a distinct way of being wrong that a firm would notice:
 *
 *   mevzuat_tur = 1        a regulation numbered 6102 is not the Commercial Code
 *   updated_on >= created  a firm following 6102 today is not owed last month
 *   notify_email not null  we have no address for a member who gave none
 *   membership exists      a preference row outlives the firm it was made in
 *   not already sent       the same consolidation, twice, in one hour
 */
describe.skipIf(!handles)('telling a firm a law it follows has changed', () => {
  async function consolidation(tx: Database, lawNumber: number, updatedOn: string, tur = 1): Promise<void> {
    counter += 1;
    const source = await tx.execute<{ id: string }>(sql`select id from sources order by id limit 1`);
    await tx.execute(sql`
      insert into legislation_updates (source_id, mevzuat_no, mevzuat_tur, tertip, title, url, updated_on)
      values (${String(source[0]?.id)}::uuid, ${lawNumber}, ${tur}, 5,
              ${`${lawNumber} sayılı metin`},
              ${`https://www.mevzuat.gov.tr/probe?No=${lawNumber}&i=${counter}`},
              ${updatedOn}::date)
    `);
  }

  async function due(tx: Database, orgId: string): Promise<{ lawNumber: number; updatedOn: string }[]> {
    const rows = await tx.execute<Record<string, unknown>>(sql`
      select law_number, updated_on::text as updated_on
        from app.due_watched_law_notices(400)
       where org_id = ${orgId}::uuid
    `);
    return [...rows].map((r) => ({ lawNumber: Number(r['law_number']), updatedOn: String(r['updated_on']) }));
  }

  /** The address is the switch: no address on file, no notice. */
  async function wantsNotices(tx: Database, userId: string): Promise<void> {
    await tx.execute(sql`
      update notification_preferences set notify_email = 'avukat@probe.test' where user_id = ${userId}::uuid
    `);
  }

  const TODAY = new Date().toISOString().slice(0, 10);

  it('owes a notice for a followed law whose consolidated text changed', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, `probe-wln-a-${Date.now()}`);
      await wantsNotices(tx, f.lawyerId);
      await watchLaw(tx, f.orgId, { lawNumber: 6102, userId: f.lawyerId });
      await consolidation(tx, 6102, TODAY);

      expect(await due(tx, f.orgId)).toEqual([{ lawNumber: 6102, updatedOn: TODAY }]);

      // The name comes from what the documents call it, not from a table of ours.
      const rows = await dueWatchedLawNotices(tx, { withinDays: 400 });
      const mine = rows.filter((r) => r.orgId === f.orgId);
      expect(mine).toHaveLength(1);
      expect(mine[0]?.email).toBe('avukat@probe.test');
      expect(mine[0]?.url).toContain('mevzuat.gov.tr');
    });
  });

  /**
   * Only `mevzuat_tur = 1` is a Kanun. Announcing a regulation that happens to
   * carry the number 6102 to a firm following the Commercial Code would be
   * worse than silence.
   */
  it('does not mistake a regulation carrying the same number for the law', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, `probe-wln-b-${Date.now()}`);
      await wantsNotices(tx, f.lawyerId);
      await watchLaw(tx, f.orgId, { lawNumber: 6102, userId: f.lawyerId });
      await consolidation(tx, 6102, TODAY, 7);

      expect(await due(tx, f.orgId)).toEqual([]);
    });
  });

  /** A firm that adds 6102 today is not owed last month's amendments. */
  it('says nothing about a change from before the firm started following', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, `probe-wln-c-${Date.now()}`);
      await wantsNotices(tx, f.lawyerId);
      await consolidation(tx, 6698, '2026-01-05');
      await watchLaw(tx, f.orgId, { lawNumber: 6698, userId: f.lawyerId });

      expect(await due(tx, f.orgId)).toEqual([]);
    });
  });

  /** No address on file is the default, and silence is the correct answer. */
  it('owes nothing to a member who gave no notification address', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, `probe-wln-d-${Date.now()}`);
      await watchLaw(tx, f.orgId, { lawNumber: 6102, userId: f.lawyerId });
      await consolidation(tx, 6102, TODAY);

      expect(await due(tx, f.orgId)).toEqual([]);
    });
  });

  it('owes nothing to somebody who turned notifications off', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, `probe-wln-e-${Date.now()}`);
      await wantsNotices(tx, f.lawyerId);
      await tx.execute(sql`update notification_preferences set cadence = 'off' where user_id = ${f.lawyerId}::uuid`);
      await watchLaw(tx, f.orgId, { lawNumber: 6102, userId: f.lawyerId });
      await consolidation(tx, 6102, TODAY);

      expect(await due(tx, f.orgId)).toEqual([]);
    });
  });

  /** Recording it is the whole of what stops it arriving again every hour. */
  it('stops owing a notice once it has been sent, and owes the next change', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, `probe-wln-f-${Date.now()}`);
      await wantsNotices(tx, f.lawyerId);
      await watchLaw(tx, f.orgId, { lawNumber: 6102, userId: f.lawyerId });
      // Following it since January, so two amendments this month are both ours.
      await tx.execute(sql`update watched_laws set created_at = '2026-01-01' where org_id = ${f.orgId}::uuid`);
      await consolidation(tx, 6102, '2026-09-24');
      expect(await due(tx, f.orgId)).toEqual([{ lawNumber: 6102, updatedOn: '2026-09-24' }]);

      await recordWatchedLawNotices(tx, f.orgId, [
        { userId: f.lawyerId, lawNumber: 6102, updatedOn: '2026-09-24' },
      ]);
      expect(await due(tx, f.orgId)).toEqual([]);

      // A second amendment is a second notice: the record is per date, not per law.
      await consolidation(tx, 6102, '2026-09-25');
      expect(await due(tx, f.orgId)).toEqual([{ lawNumber: 6102, updatedOn: '2026-09-25' }]);

      // And recording the same one twice is not an error.
      await recordWatchedLawNotices(tx, f.orgId, [
        { userId: f.lawyerId, lawNumber: 6102, updatedOn: '2026-09-24' },
      ]);
    });
  });

  /** Unfollowing stops it. The row stays, marked deleted; the notices stop. */
  it('stops owing anything once the law is taken off the list', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, `probe-wln-g-${Date.now()}`);
      await wantsNotices(tx, f.lawyerId);
      await watchLaw(tx, f.orgId, { lawNumber: 6102, userId: f.lawyerId });
      await consolidation(tx, 6102, TODAY);
      expect(await due(tx, f.orgId)).toHaveLength(1);

      await unwatchLaw(tx, f.orgId, { lawNumber: 6102, userId: f.lawyerId });
      expect(await due(tx, f.orgId)).toEqual([]);
    });
  });

  /** One firm's watch list is not another's, whatever they follow in common. */
  it('tells only the firm that follows it', async () => {
    await inRolledBackTx(async (tx) => {
      const mine = await firm(tx, `probe-wln-h-${Date.now()}`);
      const theirs = await firm(tx, `probe-wln-i-${Date.now()}`);
      await wantsNotices(tx, mine.lawyerId);
      await wantsNotices(tx, theirs.lawyerId);
      await watchLaw(tx, mine.orgId, { lawNumber: 6102, userId: mine.lawyerId });
      await consolidation(tx, 6102, TODAY);

      expect(await due(tx, mine.orgId)).toHaveLength(1);
      expect(await due(tx, theirs.orgId)).toEqual([]);
    });
  });

  /** A preference row outlives the membership it was made under. */
  it('stops telling somebody who has left the firm', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, `probe-wln-j-${Date.now()}`);
      await wantsNotices(tx, f.lawyerId);
      await watchLaw(tx, f.orgId, { lawNumber: 6102, userId: f.lawyerId });
      await consolidation(tx, 6102, TODAY);
      expect(await due(tx, f.orgId)).toHaveLength(1);

      await tx.execute(sql`delete from memberships where org_id = ${f.orgId}::uuid and user_id = ${f.lawyerId}::uuid`);
      expect(await due(tx, f.orgId)).toEqual([]);
    });
  });
});
