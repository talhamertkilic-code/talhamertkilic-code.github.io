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
    insert into users (id, auth_subject, email)
    values (gen_random_uuid(), ${`probe-${slug}`}, ${`avukat-${slug}@probe.test`}) returning id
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
