import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { approveDraft } from './approval.js';
import { createDatabase, type Database } from './client.js';
import { loadPendingItems } from './delivery.js';
import { editDraft, editDraftEnglish, getDraftView } from './drafts.js';
import { storeTranslation } from './translations.js';

/**
 * English for English readers, and a text that cannot change once approved -
 * through the code that approves and the code that sends.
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

/** Refused inside a savepoint, so the transaction survives to check the next thing. */
async function refusal(tx: Database, body: (sp: Database) => Promise<unknown>): Promise<string> {
  try {
    await tx.transaction(async (sp) => {
      await body(sp as unknown as Database);
    });
  } catch (error) {
    return error instanceof Error ? `${error.message} ${String((error as { cause?: unknown }).cause ?? '')}` : String(error);
  }
  throw new Error('it was allowed');
}

interface Setup {
  orgId: string;
  lawyerId: string;
  draftId: string;
  summaryId: string;
  english: string;
  turkish: string;
}

async function firmWithDraft(tx: Database, slug: string): Promise<Setup> {
  const org = await tx.execute<{ id: string }>(sql`
    insert into organizations (slug, dpa_accepted_at) values (${slug}, now()) returning id
  `);
  const orgId = String(org[0]?.id);
  await tx.execute(sql`
    insert into subscriptions (org_id, plan_id, status) select ${orgId}::uuid, id, 'active' from plans where key = 'buro'
  `);
  const user = await tx.execute<{ id: string }>(sql`
    insert into users (id, auth_subject, email)
    values (gen_random_uuid(), ${`probe-${slug}`}, ${`avukat-${slug}@probe.test`}) returning id
  `);
  const lawyerId = String(user[0]?.id);
  await tx.execute(sql`insert into memberships (org_id, user_id, role) values (${orgId}::uuid, ${lawyerId}::uuid, 'lawyer')`);

  const source = await tx.execute<{ id: string }>(sql`select id from sources limit 1`);
  const doc = await tx.execute<{ id: string }>(sql`
    insert into documents (source_id, source_url, title, retrieved_via, content_hash, body_text)
    values (${String(source[0]?.id)}::uuid, ${`https://example.test/${slug}`}, 'Deneme Yönetmeliği', 'structured',
            ${createHash('sha256').update(slug).digest('hex')}, 'Bu Yönetmelik 1/1/2027 tarihinde yürürlüğe girer.')
    returning id
  `);
  const documentId = String(doc[0]?.id);
  await tx.execute(sql`
    insert into document_tags (document_id, audience, topics, urgency, confidence, classifier_version)
    values (${documentId}::uuid, 'investor', array['banking'], 'normal', 95, 'v1')
  `);
  const summary = await tx.execute<{ id: string }>(sql`
    insert into summaries (document_id, style, audience, prompt_version, model, subject_tr, body_tr)
    values (${documentId}::uuid, 'flash', 'investor', 'v1', 'test', 'Canlılık doğrulaması zorunlu', 'Yürürlük 01.01.2027.')
    returning id
  `);
  const summaryId = String(summary[0]?.id);
  const draft = await tx.execute<{ id: string }>(sql`
    insert into drafts (org_id, document_id, summary_id) values (${orgId}::uuid, ${documentId}::uuid, ${summaryId}::uuid)
    returning id
  `);
  const draftId = String(draft[0]?.id);

  const add = async (email: string, language: 'tr' | 'en') => {
    const r = await tx.execute<{ id: string }>(sql`
      insert into recipients (org_id, email, segments, language, consent_source, unsubscribe_token)
      values (${orgId}::uuid, ${email}, array['investor'], ${language}, 'existing_client', ${`tok-${email}`})
      returning id
    `);
    const id = String(r[0]?.id);
    await tx.execute(sql`
      insert into draft_recipients (org_id, draft_id, recipient_id, selection, match_reason)
      values (${orgId}::uuid, ${draftId}::uuid, ${id}::uuid, 'suggested', '{}'::jsonb)
    `);
    return id;
  };
  const turkish = await add(`tr-${slug}@probe.test`, 'tr');
  const english = await add(`en-${slug}@probe.test`, 'en');
  return { orgId, lawyerId, draftId, summaryId, english, turkish };
}

async function recipientsOf(tx: Database, draftId: string): Promise<string[]> {
  const rows = await tx.execute<{ recipient_id: string }>(sql`
    select recipient_id from draft_recipients where draft_id = ${draftId}::uuid
  `);
  return rows.map((r) => r.recipient_id);
}

describe.skipIf(!handles)('an approved text does not change', () => {
  it('refuses an edit to an approved draft, in the code and in the database', async () => {
    await inRolledBackTx(async (tx) => {
      const s = await firmWithDraft(tx, 'probe-en-freeze');
      await tx.execute(sql`delete from draft_recipients where draft_id = ${s.draftId}::uuid`);
      await approveDraft(tx, s.orgId, { draftId: s.draftId, userId: s.lawyerId, expectedRecipientIds: [] });

      await expect(
        editDraft(tx, s.orgId, { draftId: s.draftId, userId: s.lawyerId, bodyTr: 'Onaydan sonra yazılmış metin.' }),
      ).rejects.toThrow(/onay bu metni kapsadı/);

      const message = await refusal(tx, (sp) => sp.execute(sql`
        update drafts set body_tr = 'Kod yolunu atlayan bir düzenleme.' where id = ${s.draftId}::uuid
      `));
      expect(message).toMatch(/red line #2/);

      // The retention sweep emptying an archived body is not an edit.
      await tx.execute(sql`update drafts set status = 'sent' where id = ${s.draftId}::uuid`);
      await tx.execute(sql`update drafts set body_tr = null, body_en = null, lifecycle = 'archived' where id = ${s.draftId}::uuid`);
    });
  });
});

describe.skipIf(!handles)('the application’s one door to the queues', () => {
  it('lets a firm start its own delivery run and ask for its own translation, and nothing else', async () => {
    await inRolledBackTx(async (tx) => {
      const mine = await firmWithDraft(tx, 'probe-en-queue-a');
      const theirs = await firmWithDraft(tx, 'probe-en-queue-b');

      await tx.execute(sql`set local role mr_app`);
      await tx.execute(sql`select set_config('app.current_org_id', ${mine.orgId}, true)`);

      const own = await tx.execute<{ id: number | null }>(sql`
        select app.enqueue_from_app('deliver', jsonb_build_object('bundleForOrgId', ${mine.orgId}::text, 'immediate', true)) as id
      `);
      expect(own[0]?.id).not.toBeNull();
      await tx.execute(sql`
        select app.enqueue_from_app('summarise', jsonb_build_object('job', 'translate', 'summaryId', ${mine.summaryId}::text))
      `);

      expect(await refusal(tx, (sp) => sp.execute(sql`
        select app.enqueue_from_app('deliver', jsonb_build_object('bundleForOrgId', ${theirs.orgId}::text))
      `))).toMatch(/only start its own delivery run/);
      expect(await refusal(tx, (sp) => sp.execute(sql`
        select app.enqueue_from_app('summarise', jsonb_build_object('job', 'translate', 'summaryId', ${theirs.summaryId}::text))
      `))).toMatch(/has a draft of/);
      expect(await refusal(tx, (sp) => sp.execute(sql`
        select app.enqueue_from_app('crawl', jsonb_build_object('sourceId', gen_random_uuid()::text))
      `))).toMatch(/may not queue this job/);
      expect(await refusal(tx, (sp) => sp.execute(sql`
        select app.enqueue('deliver', '{}'::jsonb)
      `))).toMatch(/permission denied/);
    });
  });
});

describe.skipIf(!handles)('English for English readers', () => {
  it('waits for an English text when an English reader is on the list', async () => {
    await inRolledBackTx(async (tx) => {
      const s = await firmWithDraft(tx, 'probe-en-wait');
      await expect(
        approveDraft(tx, s.orgId, { draftId: s.draftId, userId: s.lawyerId, expectedRecipientIds: await recipientsOf(tx, s.draftId) }),
      ).rejects.toThrow(/İngilizce metin henüz hazır değil/);
    });
  });

  it('pins the English at approval, and sends it to the English reader only', async () => {
    await inRolledBackTx(async (tx) => {
      const s = await firmWithDraft(tx, 'probe-en-pin');
      await storeTranslation(tx, {
        summaryId: s.summaryId, promptVersion: 't1', model: 'test', status: 'ready',
        subject: 'Liveness verification mandatory', body: 'In force from 1 January 2027.', inputTokens: 0, outputTokens: 0,
      });

      const view = await getDraftView(tx, s.orgId, s.draftId);
      expect(view?.english.effective?.body).toBe('In force from 1 January 2027.');

      await approveDraft(tx, s.orgId, { draftId: s.draftId, userId: s.lawyerId, expectedRecipientIds: await recipientsOf(tx, s.draftId) });

      // A newer translation after approval changes nothing that was approved.
      await storeTranslation(tx, {
        summaryId: s.summaryId, promptVersion: 't2', model: 'test', status: 'ready',
        subject: 'A different subject', body: 'A different text.', inputTokens: 0, outputTokens: 0,
      });

      const items = await loadPendingItems(tx, s.orgId, { immediateOnly: false });
      const byRecipient = new Map(items.map((i) => [i.recipient_id, i]));
      expect(byRecipient.get(s.english)?.body_en).toBe('In force from 1 January 2027.');
      expect(byRecipient.get(s.english)?.subject_en).toBe('Liveness verification mandatory');
      expect(byRecipient.get(s.turkish)?.body_en).toBeNull();
      expect(byRecipient.get(s.turkish)?.body_tr).toBe('Yürürlük 01.01.2027.');
    });
  });

  /** The machine English translates the machine Turkish; once the Turkish is the lawyer's, so must the English be. */
  it('asks for the English to be reviewed after the Turkish is edited', async () => {
    await inRolledBackTx(async (tx) => {
      const s = await firmWithDraft(tx, 'probe-en-stale');
      await storeTranslation(tx, {
        summaryId: s.summaryId, promptVersion: 't1', model: 'test', status: 'ready',
        subject: 'Liveness verification mandatory', body: 'In force from 1 January 2027.', inputTokens: 0, outputTokens: 0,
      });
      await editDraft(tx, s.orgId, { draftId: s.draftId, userId: s.lawyerId, bodyTr: 'Yürürlük 01.01.2027; mevcut müşteriler kapsam dışı.' });
      const expected = await recipientsOf(tx, s.draftId);

      expect((await getDraftView(tx, s.orgId, s.draftId))?.english.stale).toBe(true);
      await expect(
        approveDraft(tx, s.orgId, { draftId: s.draftId, userId: s.lawyerId, expectedRecipientIds: expected }),
      ).rejects.toThrow(/İngilizce metni de gözden geçirip kaydedin/);

      await editDraftEnglish(tx, s.orgId, {
        draftId: s.draftId, userId: s.lawyerId, bodyEn: 'In force from 1 January 2027; existing customers are out of scope.',
      });
      expect((await getDraftView(tx, s.orgId, s.draftId))?.english.stale).toBe(false);
      await approveDraft(tx, s.orgId, { draftId: s.draftId, userId: s.lawyerId, expectedRecipientIds: expected });

      const pinned = await tx.execute<{ body_en: string; approved_en: boolean }>(sql`
        select body_en, approved_en from drafts where id = ${s.draftId}::uuid
      `);
      expect(pinned[0]).toEqual({ body_en: 'In force from 1 January 2027; existing customers are out of scope.', approved_en: true });
    });
  });
});
