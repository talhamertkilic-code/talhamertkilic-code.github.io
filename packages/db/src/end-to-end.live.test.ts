import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { approveDraft } from './approval.js';
import { createDatabase, type Database } from './client.js';
import { createDelivery, loadPendingItems, loadSendableDelivery } from './delivery.js';
import { runFanout } from './targeting.js';

/**
 * The whole path, once, against the real schema.
 *
 * Every piece of this is tested on its own and the seams between them were not,
 * which is where today's changes could have broken the product without a single
 * test going red. The delivery trigger now demands that the recipient is on the
 * approved list and that the list still hashes to what was pinned; a claim step
 * now stands between a delivery and the provider. Both were reasoned to be
 * compatible with `approveDraft`, which pins the digest and queues the items in
 * one transaction - reasoned, not demonstrated.
 *
 * `npm run ops:status` is what made the case for this: zero firms, so the chain
 * from a crawled document to a queued email has never actually run end to end on
 * this database. A path that has never been walked is a path that does not work.
 *
 * One transaction, rolled back. Nothing is sent: the test stops at the point
 * where a delivery is claimed and ready for the provider, which is the last step
 * that belongs to us.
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
  clientId: string;
  draftId: string;
}

/**
 * A firm on Büro with one lawyer, one client, and one draft waiting for review -
 * the state the product is in the moment before somebody presses approve.
 */
async function firmWithADraftWaiting(tx: Database, slug: string): Promise<Firm> {
  const org = await tx.execute<{ id: string }>(sql`
    insert into organizations (slug, dpa_accepted_at)
    values (${slug}, now())
    returning id
  `);
  const orgId = String(org[0]?.id);
  await tx.execute(sql`
    insert into subscriptions (org_id, plan_id, status)
  -- Explicitly active. The column defaults to 'trialing', and a trial only
  -- grants while its period is running, so a fixture that took the default
  -- would be a firm whose entitlements depend on a date nobody set.
    select ${orgId}::uuid, id, 'active' from plans where key = 'buro'
  `);

  const user = await tx.execute<{ id: string }>(sql`
    insert into users (id, username, password_hash)
    values (gen_random_uuid(), 'u' || substr(md5(${`e2e-${slug}`}), 1, 24), 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk')
    returning id
  `);
  const lawyerId = String(user[0]?.id);
  await tx.execute(sql`
    insert into memberships (org_id, user_id, role)
    values (${orgId}::uuid, ${lawyerId}::uuid, 'owner')
  `);

  // A mailbox connected, or the bundler has nothing to send through.
  await tx.execute(sql`
    insert into email_accounts (org_id, email_address, smtp_host, smtp_port, smtp_security,
                                smtp_username, smtp_password_ciphertext, token_key_version,
                                connected_by_user_id)
    values (${orgId}::uuid, ${`${slug}@probe.test`}, 'smtp.probe.test', 465, 'tls',
            ${`${slug}@probe.test`}, 'sealed', 1, ${lawyerId}::uuid)
  `);

  const client = await tx.execute<{ id: string }>(sql`
    insert into recipients (org_id, email, segments, consent_source, unsubscribe_token)
    values (${orgId}::uuid, ${`muvekkil-${slug}@probe.test`},
            array['investor'], 'web_form', ${`tok-${slug}`})
    returning id
  `);
  const clientId = String(client[0]?.id);

  // What a crawl pass leaves behind: a document, its tags, and a summary.
  const source = await tx.execute<{ id: string }>(sql`select id from sources limit 1`);
  const doc = await tx.execute<{ id: string }>(sql`
    insert into documents (source_id, source_url, title, retrieved_via, content_hash, body_text)
    values (${String(source[0]?.id)}::uuid, ${`https://example.test/${slug}`},
            'Ödeme Hizmetleri Yönetmeliğinde Değişiklik', 'structured/a',
            ${createHash('sha256').update(slug).digest('hex')}, 'Metin.')
    returning id
  `);
  const documentId = String(doc[0]?.id);
  await tx.execute(sql`
    insert into document_tags (document_id, audience, topics, urgency, confidence,
                              classifier_version)
    values (${documentId}::uuid, 'investor', array['tax'], 'normal', 95, 'v1')
  `);
  const summary = await tx.execute<{ id: string }>(sql`
    insert into summaries (document_id, style, audience, prompt_version, model,
                           subject_tr, body_tr)
    values (${documentId}::uuid, 'flash', 'investor', 'v1', 'test',
            'Ödeme Hizmetleri Yönetmeliği değişti', 'Kısa özet.')
    returning id
  `);
  const draft = await tx.execute<{ id: string }>(sql`
    insert into drafts (org_id, document_id, summary_id, status)
    values (${orgId}::uuid, ${documentId}::uuid, ${String(summary[0]?.id)}::uuid, 'pending_review')
    returning id
  `);

  return { orgId, lawyerId, clientId, draftId: String(draft[0]?.id) };
}

describe.skipIf(!handles)('a document reaching a client, end to end', () => {
  /**
   * The path the product is: fan-out proposes who it concerns, the lawyer
   * approves exactly that list, the items queue, the bundler groups them into
   * one email, and the sender claims it.
   *
   * Each step's guard is proved elsewhere. What this proves is that they let the
   * ordinary case through - which is the thing a guard added in a hurry breaks.
   */
  it('runs from a crawled document to a delivery ready to send', async () => {
    await inRolledBackTx(async (tx) => {
      const firm = await firmWithADraftWaiting(tx, 'e2e-happy');

      // 1. Fan-out: who does this concern?
      const fanout = await runFanout(tx, firm.orgId, firm.draftId);
      expect(fanout.suggested).toBe(1);

      const proposed = await tx.execute<{ recipient_id: string }>(sql`
        select recipient_id from draft_recipients where draft_id = ${firm.draftId}::uuid
      `);
      expect(proposed.map((r) => r.recipient_id)).toEqual([firm.clientId]);

      // 2. The lawyer approves exactly the list they were shown.
      const approval = await approveDraft(tx, firm.orgId, {
        draftId: firm.draftId,
        userId: firm.lawyerId,
        expectedRecipientIds: [firm.clientId],
      });

      expect(approval.clientDeliveryEnabled).toBe(true);
      expect(approval.approvedRecipientCount).toBe(1);
      // The step today's trigger could have broken: approval queues the items in
      // the same transaction that pins the digest, so the digest check must see
      // a list that matches.
      expect(approval.queuedItems).toBe(1);

      // 3. The bundler groups a firm's approved items into one email per client.
      const pending = await loadPendingItems(tx, firm.orgId, { immediateOnly: false });
      expect(pending).toHaveLength(1);
      expect(pending[0]?.recipient_id).toBe(firm.clientId);

      const account = await tx.execute<{ id: string }>(sql`
        select id from email_accounts where org_id = ${firm.orgId}::uuid
      `);
      const bundled = await createDelivery(tx, firm.orgId, {
        recipientId: firm.clientId,
        emailAccountId: String(account[0]?.id),
        subjectTr: 'Bu haftanın mevzuat özeti',
        digestDate: '2026-09-11',
        isImmediate: false,
        itemIds: pending.map((p) => p.item_id),
      });
      expect(bundled.created).toBe(true);

      // 4. The sender re-checks every gate, then claims it.
      const deliveryId = bundled.created ? bundled.deliveryId : '';
      const sendable = await loadSendableDelivery(
        tx, firm.orgId, deliveryId, 'https://mevzudar.test',
      );
      expect(sendable).not.toBeNull();

      const claimed = await tx.execute<{ ok: boolean }>(sql`
        select app.claim_delivery_for_sending(${deliveryId}::uuid) as ok
      `);
      expect(claimed[0]?.ok).toBe(true);

      // Which is where we stop: everything after this belongs to Gmail.
      const state = await tx.execute<{ status: string }>(sql`
        select status::text as status from deliveries where id = ${deliveryId}::uuid
      `);
      expect(state[0]?.status).toBe('sending');
    });
  });

  /**
   * The same path on Solo, which sends since 2026-10-05 (20261005150000): the
   * client is suggested, the approval covers them, and an item is queued - the
   * package line is the number of clients and seats now, not whether to send.
   */
  it('runs the same way on Solo, up to the queued item', async () => {
    await inRolledBackTx(async (tx) => {
      const firm = await firmWithADraftWaiting(tx, 'e2e-solo');
      await tx.execute(sql`
        update subscriptions set plan_id = (select id from plans where key = 'solo')
         where org_id = ${firm.orgId}::uuid
      `);

      const fanout = await runFanout(tx, firm.orgId, firm.draftId);
      expect(fanout.suggested).toBe(1);

      const approval = await approveDraft(tx, firm.orgId, {
        draftId: firm.draftId,
        userId: firm.lawyerId,
        expectedRecipientIds: [firm.clientId],
      });

      expect(approval.clientDeliveryEnabled).toBe(true);
      expect(approval.queuedItems).toBe(1);
    });
  });

  /**
   * A firm whose subscription lapsed: the one firm left without client delivery.
   * Approval has nothing to queue - and that has to be a quiet zero rather than
   * an error, or the lawyer's approval button fails for a reason that is not a
   * failure.
   */
  it('approves without queuing anything for a firm without client delivery', async () => {
    await inRolledBackTx(async (tx) => {
      const firm = await firmWithADraftWaiting(tx, 'e2e-lapsed');
      await tx.execute(sql`
        update subscriptions set status = 'expired' where org_id = ${firm.orgId}::uuid
      `);

      const fanout = await runFanout(tx, firm.orgId, firm.draftId);
      expect(fanout.outcome).toBe('not_entitled');

      const approval = await approveDraft(tx, firm.orgId, {
        draftId: firm.draftId,
        userId: firm.lawyerId,
        expectedRecipientIds: [],
      });

      expect(approval.clientDeliveryEnabled).toBe(false);
      expect(approval.queuedItems).toBe(0);

      const state = await tx.execute<{ status: string }>(sql`
        select status::text as status from drafts where id = ${firm.draftId}::uuid
      `);
      expect(state[0]?.status).toBe('approved');
    });
  });

  /**
   * The refusal that protects the lawyer's name. Fan-out may run again between
   * the screen being drawn and approve being pressed - a client added that
   * morning, an opt-out arriving - and reconciling silently would put their
   * approval on a list they never saw.
   */
  it('refuses when the list moved between the screen and the button', async () => {
    await inRolledBackTx(async (tx) => {
      const firm = await firmWithADraftWaiting(tx, 'e2e-moved');
      await runFanout(tx, firm.orgId, firm.draftId);

      // Somebody else adds a client to the same draft.
      const late = await tx.execute<{ id: string }>(sql`
        insert into recipients (org_id, email, segments, consent_source, unsubscribe_token)
        values (${firm.orgId}::uuid, 'sonradan@probe.test', array['investor'],
                'web_form', 'tok-sonradan')
        returning id
      `);
      await tx.execute(sql`
        insert into draft_recipients (org_id, draft_id, recipient_id)
        values (${firm.orgId}::uuid, ${firm.draftId}::uuid, ${String(late[0]?.id)}::uuid)
      `);

      await expect(
        approveDraft(tx, firm.orgId, {
          draftId: firm.draftId,
          userId: firm.lawyerId,
          expectedRecipientIds: [firm.clientId],
        }),
      ).rejects.toThrow();

      const state = await tx.execute<{ status: string }>(sql`
        select status::text as status from drafts where id = ${firm.draftId}::uuid
      `);
      expect(state[0]?.status).toBe('pending_review');
    });
  });
});
