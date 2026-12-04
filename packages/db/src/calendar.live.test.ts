import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { DEADLINE_EXTRACTOR_VERSION, extractDeadlines } from '@mr/core';
import {
  calendarFeedItems,
  documentsToScan,
  dueDeadlineReminders,
  listCalendar,
  recordDeadlineReminders,
  removeCalendarFeed,
  setCalendarFeed,
  storeDeadlines,
} from './calendar.js';
import { createDatabase, type Database } from './client.js';

/**
 * The compliance calendar, through the code that stores and reads it. One rolled
 * back transaction per test; nothing is left behind.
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

const TEXT = [
  'MADDE 1 – (1) Bankalar, sistemlerini 31/12/2026 tarihine kadar bu Yönetmeliğe uygun hâle getirir.',
  'MADDE 2 – (1) Bu Yönetmelik 1/1/2027 tarihinde yürürlüğe girer.',
].join('\n');

async function firmWithDraft(
  tx: Database,
  slug: string,
  status: 'pending_review' | 'discarded' = 'pending_review',
): Promise<{ orgId: string; userId: string; documentId: string; draftId: string }> {
  const org = await tx.execute<{ id: string }>(sql`
    insert into organizations (slug, dpa_accepted_at) values (${slug}, now()) returning id
  `);
  const orgId = String(org[0]?.id);
  await tx.execute(sql`
    insert into subscriptions (org_id, plan_id, status)
    select ${orgId}::uuid, id, 'active' from plans where key = 'solo'
  `);
  const user = await tx.execute<{ id: string }>(sql`
    insert into users (id, auth_subject, email)
    values (gen_random_uuid(), ${`probe-${slug}`}, ${`avukat-${slug}@probe.test`}) returning id
  `);
  const userId = String(user[0]?.id);
  // A membership creates the member's notification preferences (daily, by default).
  await tx.execute(sql`insert into memberships (org_id, user_id) values (${orgId}::uuid, ${userId}::uuid)`);

  const source = await tx.execute<{ id: string }>(sql`select id from sources limit 1`);
  const doc = await tx.execute<{ id: string }>(sql`
    insert into documents (source_id, source_url, title, retrieved_via, content_hash, body_text, published_at)
    values (${String(source[0]?.id)}::uuid, ${`https://example.test/${slug}`}, 'Deneme Yönetmeliği', 'structured',
            ${createHash('sha256').update(slug).digest('hex')}, ${TEXT}, '2026-09-10T00:00:00+03:00')
    returning id
  `);
  const documentId = String(doc[0]?.id);
  const summary = await tx.execute<{ id: string }>(sql`
    insert into summaries (document_id, style, audience, prompt_version, model, subject_tr, body_tr)
    values (${documentId}::uuid, 'flash', 'investor', 'v1', 'test', 'Bankalar için uyum süresi', 'Özet.')
    returning id
  `);

  const draft = await tx.execute<{ id: string }>(sql`
    insert into drafts (org_id, document_id, summary_id, status, discarded_at, discard_reason)
    values (${orgId}::uuid, ${documentId}::uuid, ${String(summary[0]?.id)}::uuid, ${status}::draft_status,
            ${status === 'discarded' ? new Date().toISOString() : null}::timestamptz,
            ${status === 'discarded' ? 'İlgisiz' : null})
    returning id
  `);
  return { orgId, userId, documentId, draftId: String(draft[0]?.id) };
}

describe.skipIf(!handles)('the compliance calendar', () => {
  it('reads a document once per reader version, and puts its dates on the firm’s calendar', async () => {
    await inRolledBackTx(async (tx) => {
      const { orgId, documentId, draftId } = await firmWithDraft(tx, 'probe-cal-a');

      const pending = await documentsToScan(tx, DEADLINE_EXTRACTOR_VERSION, 1000);
      const mine = pending.find((d) => d.id === documentId);
      expect(mine?.publishedOn).toBe('2026-09-10');

      await storeDeadlines(tx, documentId, DEADLINE_EXTRACTOR_VERSION, extractDeadlines(TEXT, mine?.publishedOn ?? null));
      const again = await documentsToScan(tx, DEADLINE_EXTRACTOR_VERSION, 1000);
      expect(again.some((d) => d.id === documentId)).toBe(false);

      const calendar = await listCalendar(tx, orgId, { from: '2026-01-01', to: '2027-12-31' });
      expect(calendar.map((c) => [c.kind, c.dueOn, c.basis, c.draftId])).toEqual([
        ['deadline', '2026-12-31', 'explicit_date', draftId],
        ['effective', '2027-01-01', 'explicit_date', draftId],
      ]);
      expect(calendar[0]?.subjectTr).toBe('Bankalar için uyum süresi');
    });
  });

  it('leaves a discarded draft’s dates off the calendar', async () => {
    await inRolledBackTx(async (tx) => {
      const { orgId, documentId } = await firmWithDraft(tx, 'probe-cal-b', 'discarded');
      await storeDeadlines(tx, documentId, DEADLINE_EXTRACTOR_VERSION, extractDeadlines(TEXT, '2026-09-10'));
      expect(await listCalendar(tx, orgId, { from: '2026-01-01', to: '2027-12-31' })).toEqual([]);
    });
  });

  it('serves the dates at the subscription address, and nothing once the address is replaced', async () => {
    await inRolledBackTx(async (tx) => {
      const { orgId, userId, documentId } = await firmWithDraft(tx, 'probe-cal-c');
      await storeDeadlines(tx, documentId, DEADLINE_EXTRACTOR_VERSION, extractDeadlines(TEXT, '2026-09-10'));

      const first = createHash('sha256').update('first-token').digest('hex');
      const second = createHash('sha256').update('second-token').digest('hex');
      await setCalendarFeed(tx, orgId, { tokenHash: first, userId });
      const range = { from: '2026-01-01', to: '2027-12-31' };
      expect((await calendarFeedItems(tx, first, range))?.map((i) => i.dueOn)).toEqual(['2026-12-31', '2027-01-01']);

      expect(await setCalendarFeed(tx, orgId, { tokenHash: second, userId })).toEqual({ replaced: true });
      expect(await calendarFeedItems(tx, first, range)).toBeNull();
      expect(await calendarFeedItems(tx, second, range)).toHaveLength(2);

      await removeCalendarFeed(tx, orgId);
      expect(await calendarFeedItems(tx, second, range)).toBeNull();
    });
  });

  it('reminds each member seven days and one day before, once each', async () => {
    await inRolledBackTx(async (tx) => {
      const { orgId, userId, documentId } = await firmWithDraft(tx, 'probe-cal-d');
      await storeDeadlines(tx, documentId, DEADLINE_EXTRACTOR_VERSION, extractDeadlines(TEXT, '2026-09-10'));

      const weekBefore = (await dueDeadlineReminders(tx, '2026-12-24')).filter((r) => r.orgId === orgId);
      expect(weekBefore.map((r) => [r.kind, r.dueOn, r.daysBefore])).toEqual([['deadline', '2026-12-31', 7]]);

      await recordDeadlineReminders(tx, orgId, weekBefore);
      expect((await dueDeadlineReminders(tx, '2026-12-24')).filter((r) => r.orgId === orgId)).toEqual([]);

      // Replacing the rows - a better reader - does not send the same reminder again.
      await storeDeadlines(tx, documentId, 'd-next', extractDeadlines(TEXT, '2026-09-10'));
      expect((await dueDeadlineReminders(tx, '2026-12-24')).filter((r) => r.orgId === orgId)).toEqual([]);

      const dayBefore = (await dueDeadlineReminders(tx, '2026-12-30')).filter((r) => r.orgId === orgId);
      expect(dayBefore.map((r) => [r.dueOn, r.daysBefore, r.userId])).toEqual([['2026-12-31', 1, userId]]);

      await tx.execute(sql`update notification_preferences set cadence = 'off' where user_id = ${userId}::uuid`);
      expect((await dueDeadlineReminders(tx, '2026-12-30')).filter((r) => r.orgId === orgId)).toEqual([]);
    });
  });
});
