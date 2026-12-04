import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { approveDraft } from './approval.js';
import { createDatabase, type Database } from './client.js';
import { digestCadenceOf, getDeliverySettings, setDeliverySettings } from './delivery-settings.js';

/**
 * Every firm's approved work goes out at its hour, on its day.
 *
 * Before 20260914140000 the digest job only saw firms with a settings row, and
 * only a custom sending domain ever created one: a firm that never set one up
 * approved drafts into an evening digest that was never scheduled.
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

/** A Büro firm with one approved, non-critical draft waiting for its digest. */
async function firmWithApprovedWork(tx: Database, slug: string, pending = true): Promise<{ orgId: string; lawyerId: string }> {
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
  if (!pending) return { orgId, lawyerId };

  const source = await tx.execute<{ id: string }>(sql`select id from sources limit 1`);
  const doc = await tx.execute<{ id: string }>(sql`
    insert into documents (source_id, source_url, title, retrieved_via, content_hash, body_text)
    values (${String(source[0]?.id)}::uuid, ${`https://example.test/${slug}`}, 'Deneme Tebliği', 'structured',
            ${createHash('sha256').update(slug).digest('hex')}, 'Deneme metni.')
    returning id
  `);
  const documentId = String(doc[0]?.id);
  await tx.execute(sql`
    insert into document_tags (document_id, audience, topics, urgency, confidence, classifier_version)
    values (${documentId}::uuid, 'investor', array['banking'], 'normal', 95, 'v1')
  `);
  const summary = await tx.execute<{ id: string }>(sql`
    insert into summaries (document_id, style, audience, prompt_version, model, subject_tr, body_tr)
    values (${documentId}::uuid, 'flash', 'investor', 'v1', 'test', 'Deneme', 'Özet.') returning id
  `);
  const draft = await tx.execute<{ id: string }>(sql`
    insert into drafts (org_id, document_id, summary_id)
    values (${orgId}::uuid, ${documentId}::uuid, ${String(summary[0]?.id)}::uuid) returning id
  `);
  const draftId = String(draft[0]?.id);
  const recipient = await tx.execute<{ id: string }>(sql`
    insert into recipients (org_id, email, segments, consent_source, unsubscribe_token)
    values (${orgId}::uuid, ${`muvekkil-${slug}@probe.test`}, array['investor'], 'existing_client', ${`tok-${slug}`})
    returning id
  `);
  const recipientId = String(recipient[0]?.id);
  await tx.execute(sql`
    insert into draft_recipients (org_id, draft_id, recipient_id, selection, match_reason)
    values (${orgId}::uuid, ${draftId}::uuid, ${recipientId}::uuid, 'suggested', '{}'::jsonb)
  `);
  const approval = await approveDraft(tx, orgId, { draftId, userId: lawyerId, expectedRecipientIds: [recipientId] });
  expect(approval.queuedItems).toBe(1);
  return { orgId, lawyerId };
}

async function due(tx: Database, at: string): Promise<string[]> {
  const rows = await tx.execute<{ org_id: string }>(sql`select org_id from app.due_digest_bundles(${at}::timestamptz)`);
  return rows.map((r) => r.org_id);
}

// 2026-09-17 is a Thursday, 2026-09-18 a Friday; 15:05 UTC is 18:05 in Istanbul.
const THURSDAY_18 = '2026-09-17T15:05:00Z';
const FRIDAY_18 = '2026-09-18T15:05:00Z';
const FRIDAY_17 = '2026-09-18T14:05:00Z';

describe.skipIf(!handles)('the digest schedule', () => {
  it('delivers for a firm that never opened a settings page', async () => {
    await inRolledBackTx(async (tx) => {
      const { orgId } = await firmWithApprovedWork(tx, 'probe-digest-no-row');
      const row = await tx.execute(sql`select 1 from org_delivery_settings where org_id = ${orgId}::uuid`);
      expect(row).toHaveLength(0);

      expect(await due(tx, THURSDAY_18)).toContain(orgId);
      expect(await due(tx, FRIDAY_17)).not.toContain(orgId);
    });
  });

  it('asks nothing of a firm with nothing waiting', async () => {
    await inRolledBackTx(async (tx) => {
      const { orgId } = await firmWithApprovedWork(tx, 'probe-digest-idle', false);
      expect(await due(tx, THURSDAY_18)).not.toContain(orgId);
    });
  });

  it('holds a weekly firm’s work until its day, at its hour', async () => {
    await inRolledBackTx(async (tx) => {
      const { orgId } = await firmWithApprovedWork(tx, 'probe-digest-weekly');
      await setDeliverySettings(tx, orgId, { digestCadence: 'weekly', digestWeekday: 5 });
      expect(await digestCadenceOf(tx, orgId)).toBe('weekly');

      expect(await due(tx, THURSDAY_18)).not.toContain(orgId);
      expect(await due(tx, FRIDAY_18)).toContain(orgId);
      expect(await due(tx, FRIDAY_17)).not.toContain(orgId);
    });
  });
});

/** A connected mailbox, so the firm is past onboarding and its letters are expected to leave. */
async function withMailbox(tx: Database, orgId: string): Promise<string> {
  const rows = await tx.execute<{ id: string }>(sql`
    insert into email_accounts (org_id, email_address, smtp_host, smtp_port, smtp_security,
                                smtp_username, smtp_password_ciphertext)
    values (${orgId}::uuid, ${`buro-${orgId.slice(0, 8)}@probe.test`}, 'smtp.probe.test', 465, 'tls',
            ${`buro-${orgId.slice(0, 8)}@probe.test`}, 'sealed')
    returning id
  `);
  return String(rows[0]?.id);
}

async function findings(tx: Database): Promise<string[]> {
  const rows = await tx.execute<{ finding: string }>(sql`select finding from app.watchdog_findings()`);
  return rows.map((r) => r.finding);
}

/**
 * The watchman checked the workers, the queues and the crawler - all of them
 * ours - and nothing checked the thing the product promises: the letter.
 */
describe.skipIf(!handles)('approved letters that have not left', () => {
  it('says so when a firm with a mailbox is still waiting long after its rhythm', async () => {
    await inRolledBackTx(async (tx) => {
      const { orgId } = await firmWithApprovedWork(tx, 'probe-stuck-daily');
      // Before a mailbox is connected the firm is mid-onboarding, not broken.
      await tx.execute(sql`update delivery_items set created_at = now() - interval '3 days' where org_id = ${orgId}::uuid`);
      expect((await findings(tx)).some((f) => f.startsWith('Onaylanmış müvekkil e-postası'))).toBe(false);

      await withMailbox(tx, orgId);
      expect((await findings(tx)).some((f) => f.startsWith('Onaylanmış müvekkil e-postası gitmiyor'))).toBe(true);
    });
  });

  it('gives a weekly firm its week before saying anything', async () => {
    await inRolledBackTx(async (tx) => {
      const { orgId } = await firmWithApprovedWork(tx, 'probe-stuck-weekly');
      await withMailbox(tx, orgId);
      await setDeliverySettings(tx, orgId, { digestCadence: 'weekly', digestWeekday: 5 });
      await tx.execute(sql`update delivery_items set created_at = now() - interval '3 days' where org_id = ${orgId}::uuid`);
      expect((await findings(tx)).some((f) => f.startsWith('Onaylanmış müvekkil e-postası'))).toBe(false);

      await tx.execute(sql`update delivery_items set created_at = now() - interval '9 days' where org_id = ${orgId}::uuid`);
      expect((await findings(tx)).some((f) => f.startsWith('Onaylanmış müvekkil e-postası'))).toBe(true);
    });
  });

  /**
   * Bundling writes the delivery row and then enqueues the send. A worker that
   * stops between the two leaves a letter nobody will ever send, and its items
   * are already `bundled`, so the next bundling pass does not see them either.
   */
  it('writes the send message a stopped worker never wrote, and only once', async () => {
    await inRolledBackTx(async (tx) => {
      const { orgId } = await firmWithApprovedWork(tx, 'probe-orphan-delivery');
      const accountId = await withMailbox(tx, orgId);
      const recipient = await tx.execute<{ id: string }>(sql`
        select id from recipients where org_id = ${orgId}::uuid limit 1
      `);
      const delivery = await tx.execute<{ id: string }>(sql`
        insert into deliveries (org_id, recipient_id, email_account_id, subject_tr, digest_date, queued_at)
        values (${orgId}::uuid, ${String(recipient[0]?.id)}::uuid, ${accountId}::uuid, 'Deneme', current_date,
                now() - interval '1 hour')
        returning id
      `);
      const deliveryId = String(delivery[0]?.id);

      // The statement the schedule runs, exactly as it runs it.
      const sweep = async (): Promise<number> => {
        const rows = await tx.execute<{ queued: string | null }>(sql`
          select app.enqueue_once('deliver', jsonb_build_object('orgId', org_id::text, 'deliveryId', id::text)) as queued
            from app.unsent_deliveries()
        `);
        return rows.filter((r) => r.queued !== null).length;
      };

      expect(await sweep()).toBe(1);
      const queued = await tx.execute<{ message: Record<string, string> }>(sql`
        select message from pgmq.q_deliver where message->>'deliveryId' = ${deliveryId}
      `);
      expect(queued).toHaveLength(1);
      expect(queued[0]?.message['orgId']).toBe(orgId);

      // Its message is in the queue; a second sweep does not write another.
      expect(await sweep()).toBe(0);

      // A delivery that has been sent is not swept up at all. Claimed first: the
      // database refuses a send that skipped the claim, and so the consent gate.
      await tx.execute(sql`select app.claim_delivery_for_sending(${deliveryId}::uuid)`);
      await tx.execute(sql`update deliveries set status = 'sent', sent_at = now() where id = ${deliveryId}::uuid`);
      await tx.execute(sql`delete from pgmq.q_deliver where message->>'deliveryId' = ${deliveryId}`);
      expect(await sweep()).toBe(0);
    });
  });
});

describe.skipIf(!handles)('delivery settings', () => {
  it('has the defaults without a row, and changes only what is given', async () => {
    await inRolledBackTx(async (tx) => {
      const { orgId } = await firmWithApprovedWork(tx, 'probe-digest-settings', false);
      expect(await getDeliverySettings(tx, orgId)).toEqual({
        digestHourLocal: 18,
        digestCadence: 'daily',
        digestWeekday: 5,
        brandColor: null,
      });

      await setDeliverySettings(tx, orgId, { brandColor: '#1f4e79' });
      expect(await setDeliverySettings(tx, orgId, { digestHourLocal: 9 })).toEqual({
        digestHourLocal: 9,
        digestCadence: 'daily',
        digestWeekday: 5,
        brandColor: '#1f4e79',
      });
      // Null is "no colour", not "leave it".
      expect((await setDeliverySettings(tx, orgId, { brandColor: null })).brandColor).toBeNull();
    });
  });

  it('refuses a colour that is not a colour, and a day that is not a day', async () => {
    await inRolledBackTx(async (tx) => {
      const { orgId } = await firmWithApprovedWork(tx, 'probe-digest-refuse', false);
      const refused = async (patch: Parameters<typeof setDeliverySettings>[2]) => {
        try {
          await tx.transaction(async (sp) => {
            await setDeliverySettings(sp as unknown as Database, orgId, patch);
          });
        } catch (error) {
          return String((error as { cause?: unknown }).cause ?? error);
        }
        return 'allowed';
      };
      expect(await refused({ brandColor: 'red;background:url(x)' })).toMatch(/brand_color_hex/);
      expect(await refused({ brandColor: '#1F4E79' })).toMatch(/brand_color_hex/);
      expect(await refused({ digestWeekday: 8 })).toMatch(/weekday_range/);
    });
  });
});
