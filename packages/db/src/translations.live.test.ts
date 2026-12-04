import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { approveDraft } from './approval.js';
import { createDatabase, type Database } from './client.js';
import { loadPendingItems } from './delivery.js';
import { editDraft, editDraftTranslation, getDraftView } from './drafts.js';
import { requestDraftTranslation, storeTranslation } from './translations.js';

/**
 * English and German for their readers, and a text that cannot change once
 * approved - through the code that approves and the code that sends.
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

type Reader = 'tr' | 'en' | 'de';

interface Setup {
  orgId: string;
  lawyerId: string;
  draftId: string;
  summaryId: string;
  /** One recipient per language asked for, by language. */
  readers: Partial<Record<Reader, string>>;
}

async function firmWithDraft(
  tx: Database,
  slug: string,
  options: { plan?: string; readers?: readonly Reader[] } = {},
): Promise<Setup> {
  const org = await tx.execute<{ id: string }>(sql`
    insert into organizations (slug, dpa_accepted_at) values (${slug}, now()) returning id
  `);
  const orgId = String(org[0]?.id);
  await tx.execute(sql`
    insert into subscriptions (org_id, plan_id, status)
    select ${orgId}::uuid, id, 'active' from plans where key = ${options.plan ?? 'buro'}
  `);
  const user = await tx.execute<{ id: string }>(sql`
    insert into users (id, username, password_hash)
    values (gen_random_uuid(), 'u' || substr(md5(${`probe-${slug}`}), 1, 24), 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk') returning id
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

  const readers: Partial<Record<Reader, string>> = {};
  for (const language of options.readers ?? ['tr', 'en']) {
    const email = `${language}-${slug}@probe.test`;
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
    readers[language] = id;
  }
  return { orgId, lawyerId, draftId, summaryId, readers };
}

async function recipientsOf(tx: Database, draftId: string): Promise<string[]> {
  const rows = await tx.execute<{ recipient_id: string }>(sql`
    select recipient_id from draft_recipients where draft_id = ${draftId}::uuid
  `);
  return rows.map((r) => r.recipient_id);
}

const ENGLISH = { subject: 'Liveness verification mandatory', body: 'In force from 1 January 2027.' };
const GERMAN = { subject: 'Lebenderkennung verpflichtend', body: 'In Kraft ab 1. Januar 2027.' };

async function translated(tx: Database, summaryId: string, language: 'en' | 'de', promptVersion = 't1'): Promise<void> {
  const text = language === 'en' ? ENGLISH : GERMAN;
  await storeTranslation(tx, {
    summaryId, language, promptVersion, model: 'test', status: 'ready', ...text, inputTokens: 0, outputTokens: 0,
  });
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

      // German is frozen with the rest (20260915110000).
      expect(await refusal(tx, (sp) => sp.execute(sql`
        update drafts set body_de = 'Nach der Freigabe geschrieben.' where id = ${s.draftId}::uuid
      `))).toMatch(/red line #2/);

      // The retention sweep emptying an archived body is not an edit.
      await tx.execute(sql`update drafts set status = 'sent' where id = ${s.draftId}::uuid`);
      await tx.execute(sql`
        update drafts set body_tr = null, body_en = null, body_de = null, lifecycle = 'archived' where id = ${s.draftId}::uuid
      `);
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
      await tx.execute(sql`
        select app.enqueue_from_app('summarise', jsonb_build_object('job', 'translate', 'summaryId', ${mine.summaryId}::text, 'language', 'de'))
      `);

      expect(await refusal(tx, (sp) => sp.execute(sql`
        select app.enqueue_from_app('summarise', jsonb_build_object('job', 'translate', 'summaryId', ${mine.summaryId}::text, 'language', 'fr'))
      `))).toMatch(/No translation into "fr"/);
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
      await translated(tx, s.summaryId, 'en');

      const view = await getDraftView(tx, s.orgId, s.draftId);
      expect(view?.translations.en.effective?.body).toBe('In force from 1 January 2027.');

      await approveDraft(tx, s.orgId, { draftId: s.draftId, userId: s.lawyerId, expectedRecipientIds: await recipientsOf(tx, s.draftId) });

      // A newer translation after approval changes nothing that was approved.
      await storeTranslation(tx, {
        summaryId: s.summaryId, promptVersion: 't2', model: 'test', status: 'ready',
        subject: 'A different subject', body: 'A different text.', inputTokens: 0, outputTokens: 0,
      });

      const items = await loadPendingItems(tx, s.orgId, { immediateOnly: false });
      const byRecipient = new Map(items.map((i) => [i.recipient_id, i]));
      expect(byRecipient.get(s.readers.en!)?.body_translated).toBe('In force from 1 January 2027.');
      expect(byRecipient.get(s.readers.en!)?.subject_translated).toBe('Liveness verification mandatory');
      expect(byRecipient.get(s.readers.tr!)?.body_translated).toBeNull();
      expect(byRecipient.get(s.readers.tr!)?.body_tr).toBe('Yürürlük 01.01.2027.');
    });
  });

  /** The machine English translates the machine Turkish; once the Turkish is the lawyer's, so must the English be. */
  it('asks for the English to be reviewed after the Turkish is edited', async () => {
    await inRolledBackTx(async (tx) => {
      const s = await firmWithDraft(tx, 'probe-en-stale');
      await translated(tx, s.summaryId, 'en');
      await editDraft(tx, s.orgId, { draftId: s.draftId, userId: s.lawyerId, bodyTr: 'Yürürlük 01.01.2027; mevcut müşteriler kapsam dışı.' });
      const expected = await recipientsOf(tx, s.draftId);

      expect((await getDraftView(tx, s.orgId, s.draftId))?.translations.en.stale).toBe(true);
      await expect(
        approveDraft(tx, s.orgId, { draftId: s.draftId, userId: s.lawyerId, expectedRecipientIds: expected }),
      ).rejects.toThrow(/İngilizce metni de gözden geçirip kaydedin/);

      await editDraftTranslation(tx, s.orgId, {
        draftId: s.draftId, userId: s.lawyerId, language: 'en',
        body: 'In force from 1 January 2027; existing customers are out of scope.',
      });
      expect((await getDraftView(tx, s.orgId, s.draftId))?.translations.en.stale).toBe(false);
      await approveDraft(tx, s.orgId, { draftId: s.draftId, userId: s.lawyerId, expectedRecipientIds: expected });

      const pinned = await tx.execute<{ body_en: string; approved_en: boolean }>(sql`
        select body_en, approved_en from drafts where id = ${s.draftId}::uuid
      `);
      expect(pinned[0]).toEqual({ body_en: 'In force from 1 January 2027; existing customers are out of scope.', approved_en: true });
    });
  });
});

describe.skipIf(!handles)('German for German readers', () => {
  it('waits for a German text when a German reader is on the list', async () => {
    await inRolledBackTx(async (tx) => {
      const s = await firmWithDraft(tx, 'probe-de-wait', { readers: ['tr', 'de'] });
      // An English translation does not stand in for the German.
      await translated(tx, s.summaryId, 'en');
      await expect(
        approveDraft(tx, s.orgId, { draftId: s.draftId, userId: s.lawyerId, expectedRecipientIds: await recipientsOf(tx, s.draftId) }),
      ).rejects.toThrow(/Almanca metin henüz hazır değil/);
    });
  });

  it('pins the German at approval, and sends it to the German reader only', async () => {
    await inRolledBackTx(async (tx) => {
      const s = await firmWithDraft(tx, 'probe-de-pin', { readers: ['tr', 'de'] });
      await translated(tx, s.summaryId, 'de');
      expect((await getDraftView(tx, s.orgId, s.draftId))?.translations.de.effective?.body).toBe('In Kraft ab 1. Januar 2027.');

      await approveDraft(tx, s.orgId, { draftId: s.draftId, userId: s.lawyerId, expectedRecipientIds: await recipientsOf(tx, s.draftId) });
      await translated(tx, s.summaryId, 'de', 't2');

      const items = await loadPendingItems(tx, s.orgId, { immediateOnly: false });
      const byRecipient = new Map(items.map((i) => [i.recipient_id, i]));
      expect(byRecipient.get(s.readers.de!)?.body_translated).toBe('In Kraft ab 1. Januar 2027.');
      expect(byRecipient.get(s.readers.de!)?.subject_translated).toBe('Lebenderkennung verpflichtend');
      expect(byRecipient.get(s.readers.tr!)?.body_translated).toBeNull();

      const pinned = await tx.execute<{ approved_de: boolean; approved_en: boolean }>(sql`
        select approved_de, approved_en from drafts where id = ${s.draftId}::uuid
      `);
      expect(pinned[0]).toEqual({ approved_de: true, approved_en: false });
    });
  });

  it('asks for the German to be reviewed after the Turkish is edited', async () => {
    await inRolledBackTx(async (tx) => {
      const s = await firmWithDraft(tx, 'probe-de-stale', { readers: ['de'] });
      await translated(tx, s.summaryId, 'de');
      await editDraft(tx, s.orgId, { draftId: s.draftId, userId: s.lawyerId, bodyTr: 'Yürürlük 01.01.2027; mevcut müşteriler kapsam dışı.' });
      const expected = await recipientsOf(tx, s.draftId);

      expect((await getDraftView(tx, s.orgId, s.draftId))?.translations.de.stale).toBe(true);
      await expect(
        approveDraft(tx, s.orgId, { draftId: s.draftId, userId: s.lawyerId, expectedRecipientIds: expected }),
      ).rejects.toThrow(/Almanca metni de gözden geçirip kaydedin/);

      await editDraftTranslation(tx, s.orgId, {
        draftId: s.draftId, userId: s.lawyerId, language: 'de',
        body: 'In Kraft ab 1. Januar 2027; Bestandskunden sind ausgenommen.',
      });
      expect((await getDraftView(tx, s.orgId, s.draftId))?.translations.de.stale).toBe(false);
      await approveDraft(tx, s.orgId, { draftId: s.draftId, userId: s.lawyerId, expectedRecipientIds: expected });

      const revision = await tx.execute<{ language: string }>(sql`
        select language from draft_revisions where draft_id = ${s.draftId}::uuid order by revision_no desc limit 1
      `);
      expect(revision[0]?.language).toBe('de');
    });
  });

  it('writes to each reader in their own language', async () => {
    await inRolledBackTx(async (tx) => {
      const s = await firmWithDraft(tx, 'probe-three', { readers: ['tr', 'en', 'de'] });
      await translated(tx, s.summaryId, 'en');
      await translated(tx, s.summaryId, 'de');
      await approveDraft(tx, s.orgId, { draftId: s.draftId, userId: s.lawyerId, expectedRecipientIds: await recipientsOf(tx, s.draftId) });

      const items = await loadPendingItems(tx, s.orgId, { immediateOnly: false });
      const byRecipient = new Map(items.map((i) => [i.recipient_id, i]));
      expect(byRecipient.get(s.readers.tr!)?.body_translated).toBeNull();
      expect(byRecipient.get(s.readers.en!)?.body_translated).toBe(ENGLISH.body);
      expect(byRecipient.get(s.readers.de!)?.body_translated).toBe(GERMAN.body);
    });
  });
});

/** Reading a summary in another language is not client delivery: Solo may ask. */
describe.skipIf(!handles)('a translation to read', () => {
  it('can be asked for by a Solo firm, in either language', async () => {
    await inRolledBackTx(async (tx) => {
      const s = await firmWithDraft(tx, 'probe-solo-read', { plan: 'solo', readers: [] });
      expect(await requestDraftTranslation(tx, s.orgId, s.draftId, { language: 'de' })).toEqual({ requested: true });
      expect(await requestDraftTranslation(tx, s.orgId, s.draftId, { language: 'en' })).toEqual({ requested: true });

      // Once there is one, asking again queues nothing.
      await translated(tx, s.summaryId, 'de');
      expect(await requestDraftTranslation(tx, s.orgId, s.draftId, { language: 'de' })).toEqual({ requested: false });
    });
  });
});
