import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { DEADLINE_EXTRACTOR_VERSION, extractDeadlines, stillFound } from '@mr/core';
import {
  calendarFeedItems,
  documentsToScan,
  dueDeadlineReminders,
  hasCalendarFeed,
  keptDeadlinesToReread,
  listCalendar,
  recordDeadlineReminders,
  removeCalendarFeed,
  setCalendarFeed,
  settleKeptDeadlines,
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
    insert into users (id, username, password_hash)
    values (gen_random_uuid(), 'u' || substr(md5(${`probe-${slug}`}), 1, 24), 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk') returning id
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

      await removeCalendarFeed(tx, orgId, userId);
      expect(await calendarFeedItems(tx, second, range)).toBeNull();
    });
  });

  /**
   * The address is a credential that works without signing in, shown once to
   * whoever made it. It stops when that person could no longer make one.
   */
  it('stops answering when the lawyer who made the address leaves the firm, or becomes an assistant', async () => {
    await inRolledBackTx(async (tx) => {
      const { orgId, userId, documentId } = await firmWithDraft(tx, 'probe-cal-leaver');
      await storeDeadlines(tx, documentId, DEADLINE_EXTRACTOR_VERSION, extractDeadlines(TEXT, '2026-09-10'));
      const range = { from: '2026-01-01', to: '2027-12-31' };
      const token = createHash('sha256').update('leaver-token').digest('hex');

      await setCalendarFeed(tx, orgId, { tokenHash: token, userId });
      expect(await calendarFeedItems(tx, token, range)).toHaveLength(2);
      expect(await hasCalendarFeed(tx, orgId)).not.toBeNull();

      await tx.execute(sql`update memberships set role = 'assistant' where org_id = ${orgId}::uuid and user_id = ${userId}::uuid`);
      expect(await calendarFeedItems(tx, token, range)).toBeNull();
      expect(await hasCalendarFeed(tx, orgId)).toBeNull();

      await tx.execute(sql`update memberships set role = 'lawyer' where org_id = ${orgId}::uuid and user_id = ${userId}::uuid`);
      expect(await calendarFeedItems(tx, token, range)).toHaveLength(2);

      await tx.execute(sql`delete from memberships where org_id = ${orgId}::uuid and user_id = ${userId}::uuid`);
      expect(await calendarFeedItems(tx, token, range)).toBeNull();
      expect(await hasCalendarFeed(tx, orgId)).toBeNull();
    });
  });

  it('re-reads an archived document’s entries from the sentences they kept', async () => {
    await inRolledBackTx(async (tx) => {
      const { documentId } = await firmWithDraft(tx, 'probe-cal-archived');
      const court =
        'Anılan madde hükmü, 18.06.2026 tarihinde yapılan ilk oylamada nisap sağlanamaması üzerine 01.07.2026 ' +
        'tarihinde yapılan ikinci görüşme öncesi 20.06.2026 tarihinde yürürlüğe girmiştir.';
      const kept = 'Bu Karar yayımı tarihinde yürürlüğe girer.';
      await tx.execute(sql`
        update documents
           set body_text = null, body_purged_at = now(), lifecycle = 'archived',
               published_at = '2026-07-01T00:00:00+03:00', deadlines_scanned_version = 'd1'
         where id = ${documentId}::uuid
      `);
      await tx.execute(sql`
        insert into document_deadlines (document_id, kind, due_on, basis, quote, start_offset, end_offset, extractor_version)
        values (${documentId}::uuid, 'effective', '2026-06-18', 'explicit_date', ${court}, 0, ${court.length}, 'd1'),
               (${documentId}::uuid, 'effective', '2026-07-01', 'publication_date', ${kept}, 500, ${500 + kept.length}, 'd1')
      `);

      const stale = (await keptDeadlinesToReread(tx, DEADLINE_EXTRACTOR_VERSION, 1000)).find((d) => d.documentId === documentId);
      expect(stale?.publishedOn).toBe('2026-07-01');
      expect(stale?.rows.map((r) => r.dueOn)).toEqual(['2026-06-18', '2026-07-01']);

      const found = stillFound(stale?.rows ?? [], stale?.publishedOn ?? null);
      const rows = stale?.rows ?? [];
      await settleKeptDeadlines(tx, documentId, DEADLINE_EXTRACTOR_VERSION, {
        keep: rows.filter((_, i) => found[i]).map((r) => r.id),
        drop: rows.filter((_, i) => !found[i]).map((r) => r.id),
      });

      const after = await tx.execute<{ due_on: string; extractor_version: string }>(sql`
        select due_on::text as due_on, extractor_version from document_deadlines where document_id = ${documentId}::uuid
      `);
      expect([...after]).toEqual([{ due_on: '2026-07-01', extractor_version: DEADLINE_EXTRACTOR_VERSION }]);
      expect((await keptDeadlinesToReread(tx, DEADLINE_EXTRACTOR_VERSION, 1000)).some((d) => d.documentId === documentId)).toBe(false);
    });
  });

  it('reminds each member seven days and one day before, once each', async () => {
    await inRolledBackTx(async (tx) => {
      const { orgId, userId, documentId } = await firmWithDraft(tx, 'probe-cal-d');
      await storeDeadlines(tx, documentId, DEADLINE_EXTRACTOR_VERSION, extractDeadlines(TEXT, '2026-09-10'));

      // No address, no reminder. Since 2026-09-25 a member has none on file
      // unless they ask for one: the notification address is a delivery address
      // they give us, not an identity we require. A firm that gives none is
      // told in the panel and nowhere else, which is a choice it may make.
      expect((await dueDeadlineReminders(tx, '2026-12-24')).filter((r) => r.orgId === orgId)).toEqual([]);

      await tx.execute(sql`
        update notification_preferences set notify_email = 'avukat@probe.test' where user_id = ${userId}::uuid
      `);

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
