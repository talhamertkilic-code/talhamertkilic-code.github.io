import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { sealToken, type Config } from '@mr/core';
import { approveDraft, connectMailbox, createDatabase, runFanout, type Database } from '@mr/db';
import { readSinkMessage, startSmtpSink, type SmtpSink } from '@mr/delivery';
import { createDeliverHandler } from './handlers/deliver.js';
import type { QueueMessage } from './consumer.js';

/**
 * A client letter, from an approved draft to an SMTP server, through the firm's
 * own mailbox.
 *
 * Until this file the path had been proved in halves. `end-to-end.live.test.ts`
 * walks the database from a crawled document to a delivery claimed for sending,
 * and stops there - "everything after this belongs to Gmail". The deliver
 * handler's test fakes the database and the sender. Nothing had ever taken a
 * password sealed the way `PUT /ayarlar/posta` seals it, opened it in the
 * worker, logged in to a real SMTP server with it and handed over a letter.
 *
 * Here: the mailbox is stored with `connectMailbox` and `sealToken` exactly as
 * the route does; fan-out and approval are the real functions; the handler is
 * the one `main.ts` registers, with no sender injected, so it builds its own
 * nodemailer transport from the row; and the server is `startSmtpSink` on
 * 127.0.0.1, read back the way a mail client would. The firm lives in a
 * rolled-back transaction, so nothing stays in the database and nothing leaves
 * the machine.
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

/** A key of our own: the test must not depend on - or learn - the real one. */
const KEY = randomBytes(32);
const config = {
  PUBLIC_BASE_URL: 'https://mevzudar.test',
  TOKEN_ENCRYPTION_KEY: KEY.toString('base64'),
} as unknown as Config;

let sink: SmtpSink | null = null;

afterEach(async () => {
  await sink?.close();
  sink = null;
});

const job = (payload: Record<string, unknown>): QueueMessage => ({
  msgId: 1,
  readCount: 1,
  enqueuedAt: new Date(),
  payload,
});

interface Firm {
  orgId: string;
  ownerId: string;
  address: string;
  clientEmail: string;
  clientId: string;
  draftId: string;
}

/**
 * A Büro firm the moment before the owner presses approve: a connected mailbox,
 * one client, one draft that concerns them.
 */
async function firm(tx: Database, slug: string, mailbox: { port: number; password: string }): Promise<Firm> {
  const org = await tx.execute<{ id: string }>(sql`
    insert into organizations (slug, dpa_accepted_at) values (${slug}, now()) returning id
  `);
  const orgId = String(org[0]?.id);
  await tx.execute(sql`
    insert into subscriptions (org_id, plan_id, status) select ${orgId}::uuid, id, 'active' from plans where key = 'buro'
  `);
  const user = await tx.execute<{ id: string }>(sql`
    insert into users (id, username, password_hash)
    values (gen_random_uuid(), 'u' || substr(md5(${`deliver-${slug}`}), 1, 24),
            'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk')
    returning id
  `);
  const ownerId = String(user[0]?.id);
  await tx.execute(sql`insert into memberships (org_id, user_id, role) values (${orgId}::uuid, ${ownerId}::uuid, 'owner')`);

  // Exactly what PUT /ayarlar/posta stores once the connection test passes.
  const address = `avukat@${slug}.test`;
  await connectMailbox(tx, orgId, {
    userId: ownerId,
    emailAddress: address,
    host: '127.0.0.1',
    port: mailbox.port,
    security: 'starttls',
    username: address,
    allowInvalidCert: false,
    passwordCiphertext: sealToken(mailbox.password, KEY, { aad: orgId, keyVersion: 1 }),
    tokenKeyVersion: 1,
  });

  const clientEmail = `muvekkil@${slug}.test`;
  const recipient = await tx.execute<{ id: string }>(sql`
    insert into recipients (org_id, email, segments, consent_source, unsubscribe_token)
    values (${orgId}::uuid, ${clientEmail}, array['investor'], 'web_form', ${`tok-${slug}`})
    returning id
  `);
  const clientId = String(recipient[0]?.id);

  const source = await tx.execute<{ id: string }>(sql`select id from sources where key = 'resmi-gazete'`);
  const doc = await tx.execute<{ id: string }>(sql`
    insert into documents (source_id, source_url, title, retrieved_via, content_hash, body_text, published_at)
    values (${String(source[0]?.id)}::uuid, ${`https://example.test/${slug}`},
            'Ödeme Hizmetleri Yönetmeliğinde Değişiklik', 'structured',
            ${createHash('sha256').update(slug).digest('hex')}, 'Metin.', '2026-09-30T00:00:00+03:00')
    returning id
  `);
  const documentId = String(doc[0]?.id);
  await tx.execute(sql`
    insert into document_tags (document_id, audience, topics, urgency, confidence, classifier_version)
    values (${documentId}::uuid, 'investor', array['banking']::text[], 'normal', 95, 'v1')
  `);
  const summary = await tx.execute<{ id: string }>(sql`
    insert into summaries (document_id, style, audience, prompt_version, model, subject_tr, body_tr)
    values (${documentId}::uuid, 'flash', 'investor', 'v1', 'test',
            'Ödeme Hizmetleri Yönetmeliği değişti', 'Ödeme kuruluşlarının sermaye şartı yükseltildi.')
    returning id
  `);
  const draft = await tx.execute<{ id: string }>(sql`
    insert into drafts (org_id, document_id, summary_id, status)
    values (${orgId}::uuid, ${documentId}::uuid, ${String(summary[0]?.id)}::uuid, 'pending_review')
    returning id
  `);

  return { orgId, ownerId, address, clientEmail, clientId, draftId: String(draft[0]?.id) };
}

/** Fan-out, then the owner approves exactly the list they were shown. */
async function approve(tx: Database, f: Firm): Promise<void> {
  await runFanout(tx, f.orgId, f.draftId);
  const approval = await approveDraft(tx, f.orgId, {
    draftId: f.draftId,
    userId: f.ownerId,
    expectedRecipientIds: [f.clientId],
  });
  expect(approval.queuedItems).toBe(1);
}

/** The bundling job and then the send job, as the queue would hand them over. */
async function bundleAndSend(tx: Database, f: Firm) {
  const events: Record<string, unknown>[] = [];
  const handler = createDeliverHandler({ db: tx, config, log: (event) => events.push(event) });

  expect(await handler(job({ bundleForOrgId: f.orgId }))).toEqual({ ok: true });

  const delivery = await tx.execute<{ id: string }>(sql`
    select id from deliveries where org_id = ${f.orgId}::uuid
  `);
  expect(delivery).toHaveLength(1);
  const deliveryId = String(delivery[0]?.id);

  const result = await handler(job({ orgId: f.orgId, deliveryId }));
  const state = await tx.execute<{ status: string }>(sql`
    select status::text as status from deliveries where id = ${deliveryId}::uuid
  `);
  return { result, status: state[0]?.status, events };
}

describe.skipIf(!handles)('a client letter, through the firm’s own mailbox', () => {
  it('opens the sealed password in the worker, logs in, and delivers the letter', async () => {
    await inRolledBackTx(async (tx) => {
      const slug = `deliver-live-${Date.now()}`;
      const password = 'abcdefghijklmnop';
      sink = await startSmtpSink({ credentials: { user: `avukat@${slug}.test`, pass: password } });

      const f = await firm(tx, slug, { port: sink.port, password });
      await approve(tx, f);
      const { result, status } = await bundleAndSend(tx, f);

      expect(result).toEqual({ ok: true });
      expect(status).toBe('sent');

      // One letter, from the firm's address, to the client, logged in as the firm.
      expect(sink.messages).toHaveLength(1);
      const [message] = sink.messages;
      expect(message?.auth).toEqual({ user: f.address, pass: password });
      expect(message?.from).toBe(f.address);
      expect(message?.to).toEqual([f.clientEmail]);

      // What the client reads: the summary, and the way out.
      const read = readSinkMessage(message?.data ?? '');
      expect(read.headers['from']).toContain(f.address);
      expect(read.text).toContain('Ödeme kuruluşlarının sermaye şartı yükseltildi.');
      expect(read.text).toContain(`/abonelik/tok-${slug}`);
      expect(read.headers['list-unsubscribe']).toContain(`/abonelik/tok-${slug}`);
    });
  });

  /**
   * The failure a firm will actually meet: the app password was revoked or the
   * mailbox password changed after connecting. The letter must not count as
   * sent, and the reason must land next to the connection in the panel - the
   * only place the person who can fix it will look.
   */
  it('when the password no longer works, fails the letter and tells the panel', async () => {
    await inRolledBackTx(async (tx) => {
      const slug = `deliver-refused-${Date.now()}`;
      sink = await startSmtpSink({ credentials: { user: `avukat@${slug}.test`, pass: 'the-new-password' } });

      const f = await firm(tx, slug, { port: sink.port, password: 'the-revoked-one' });
      await approve(tx, f);
      const { result, status } = await bundleAndSend(tx, f);

      expect(result.ok).toBe(false);
      expect(status).not.toBe('sent');
      expect(sink.messages).toHaveLength(0);

      const account = await tx.execute<{ last_error: string | null }>(sql`
        select last_error from email_accounts where org_id = ${f.orgId}::uuid and revoked_at is null
      `);
      expect(account[0]?.last_error).toMatch(/şifre/);
    });
  });
});
