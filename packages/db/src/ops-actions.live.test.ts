import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql as q } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { Database } from './client.js';
import { intervene } from './ops-actions.js';
import * as schema from './schema/index.js';

/**
 * The operations brain's hands, tried against the database.
 *
 * Each intervention runs inside a transaction that is rolled back, so nothing
 * here changes the running system. What is pinned: each action does what it
 * says and only that, a refusal is a refusal rather than a quiet success, and
 * every attempt - done, refused, failed - is written down.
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
const client = url ? postgres(url, { max: 1, onnotice: () => {} }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end({ timeout: 5 });
});

class Rollback extends Error {}

/** Everything inside happens and is then undone. Nested transactions are savepoints. */
async function inRolledBackTx(body: (tx: Database) => Promise<void>): Promise<void> {
  if (!db) return;
  try {
    await db.transaction(async (tx) => {
      await body(tx as unknown as Database);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

async function one<T extends Record<string, unknown>>(tx: Database, query: ReturnType<typeof q>): Promise<T | undefined> {
  const rows = await tx.execute<T>(query);
  return rows[0] as T | undefined;
}

const WHY = 'test: kullanıcı böyle istedi';

describe.skipIf(!db)('the operations brain’s hands', () => {
  it('closes an open alert with the reason as its note, and says so when there is none', async () => {
    await inRolledBackTx(async (tx) => {
      await tx.execute(q`select app.raise_alert('test:ops-actions', 'p2'::alert_severity, 'Deneme alarmı', null, null)`);

      const result = await intervene(tx, { action: 'alert-resolve', target: 'test:ops-actions', reason: WHY, actor: 'claude' });
      expect(result.outcome).toBe('done');
      const alert = await one<{ status: string; note: string }>(tx, q`
        select status::text as status, resolution_note_tr as note from operator_alerts where dedupe_key = 'test:ops-actions'
      `);
      expect(alert?.status).toBe('resolved');
      expect(alert?.note).toContain(WHY);

      const again = await intervene(tx, { action: 'alert-resolve', target: 'test:ops-actions', reason: WHY, actor: 'claude' });
      expect(again.outcome).toBe('refused');
    });
  });

  it('suspends an active source and brings it back, and never opens one that has no adapter', async () => {
    await inRolledBackTx(async (tx) => {
      const active = await one<{ key: string }>(tx, q`select key from sources where status = 'active' order by key limit 1`);
      const key = String(active?.key);

      expect((await intervene(tx, { action: 'source-pause', target: key, reason: WHY, actor: 'operator' })).outcome).toBe('done');
      const suspended = await one<{ s: string; why: string }>(tx, q`
        select status::text as s, suspended_reason as why from sources where key = ${key}
      `);
      expect(suspended?.s).toBe('suspended');
      expect(suspended?.why).toBe(WHY);
      expect((await intervene(tx, { action: 'source-pause', target: key, reason: WHY, actor: 'operator' })).outcome).toBe('refused');

      expect((await intervene(tx, { action: 'source-resume', target: key, reason: WHY, actor: 'operator' })).outcome).toBe('done');
      expect((await one<{ s: string }>(tx, q`select status::text as s from sources where key = ${key}`))?.s).toBe('active');

      const paused = await one<{ key: string }>(tx, q`select key from sources where status = 'paused' limit 1`);
      if (paused) {
        const result = await intervene(tx, { action: 'source-resume', target: String(paused.key), reason: WHY, actor: 'operator' });
        expect(result.outcome).toBe('refused');
      }
    });
  });

  it('closes a breaker but leaves the institution’s own "slow down" in place', async () => {
    await inRolledBackTx(async (tx) => {
      await tx.execute(q`
        insert into domain_leases (domain, consecutive_failures, circuit_open_until, delay_multiplier)
        values ('ops-actions.test', 6, now() + interval '20 hours', 4)
        on conflict (domain) do update
          set consecutive_failures = 6, circuit_open_until = now() + interval '20 hours', delay_multiplier = 4
      `);

      const result = await intervene(tx, { action: 'breaker-reset', target: 'ops-actions.test', reason: WHY, actor: 'claude' });
      expect(result.outcome).toBe('done');

      const lease = await one<{ open: string | null; failures: number; multiplier: string }>(tx, q`
        select circuit_open_until as open, consecutive_failures as failures, delay_multiplier::text as multiplier
          from domain_leases where domain = 'ops-actions.test'
      `);
      expect(lease?.open).toBeNull();
      expect(Number(lease?.failures)).toBe(0);
      // The courtesy contract: a 429/503 slows us down until midnight, whatever we do.
      expect(Number(lease?.multiplier)).toBe(4);

      const again = await intervene(tx, { action: 'breaker-reset', target: 'ops-actions.test', reason: WHY, actor: 'claude' });
      expect(again.outcome).toBe('refused');
    });
  });

  it('takes back a job that died of exhaustion, and not one that simply finished', async () => {
    await inRolledBackTx(async (tx) => {
      const sent = await one<{ id: string }>(tx, q`
        select app.enqueue('notify', '{"job":"silence-check"}'::jsonb)::text as id
      `);
      const id = String(sent?.id);
      // Five deliveries, as the worker would have made before giving up.
      for (let n = 0; n < 5; n += 1) await tx.execute(q`select * from pgmq.read('notify', 0, 1000)`);
      await tx.execute(q`select pgmq.archive('notify', ${Number(id)}::bigint)`);

      const retried = await intervene(tx, { action: 'dead-letter-retry', target: `notify:${id}`, reason: WHY, actor: 'claude' });
      expect(retried.outcome).toBe('done');

      const finished = await one<{ id: string }>(tx, q`
        select app.enqueue('notify', '{"job":"dsr-deadlines"}'::jsonb)::text as id
      `);
      await tx.execute(q`select pgmq.archive('notify', ${Number(finished?.id)}::bigint)`);
      const refused = await intervene(tx, {
        action: 'dead-letter-retry',
        target: `notify:${String(finished?.id)}`,
        reason: WHY,
        actor: 'claude',
      });
      expect(refused.outcome).toBe('refused');

      const unknownQueue = await intervene(tx, { action: 'dead-letter-retry', target: 'fihrist:1', reason: WHY, actor: 'claude' });
      expect(unknownQueue.outcome).toBe('refused');
    });
  });

  it('writes every attempt down - done and refused alike - and asks a reason for each', async () => {
    await inRolledBackTx(async (tx) => {
      const before = Number((await one<{ n: number }>(tx, q`select count(*)::int as n from ops_interventions`))?.n);

      await intervene(tx, { action: 'deliveries-sweep', target: '-', reason: WHY, actor: 'operator' });
      await intervene(tx, { action: 'source-crawl', target: 'boyle-bir-kaynak-yok', reason: WHY, actor: 'claude' });
      const noReason = await intervene(tx, { action: 'watchdog-run', target: '-', reason: ' ab ', actor: 'claude' });
      expect(noReason.outcome).toBe('refused');

      const rows = await tx.execute<{ action: string; outcome: string; actor: string; reason: string }>(q`
        select action, outcome, actor, reason from ops_interventions order by happened_at desc, action limit 2
      `);
      const after = Number((await one<{ n: number }>(tx, q`select count(*)::int as n from ops_interventions`))?.n);
      // Two recorded; the one with no reason was refused before it touched anything.
      expect(after - before).toBe(2);
      expect(rows.map((r) => r.outcome).sort()).toEqual(['done', 'refused']);
      expect(rows.every((r) => r.reason === WHY)).toBe(true);
    });
  });

  it('keeps the log out of the API’s reach', async () => {
    await inRolledBackTx(async (tx) => {
      await tx.execute(q`set local role mr_app`);
      // drizzle wraps the driver's error; the refusal itself is the cause.
      const why = await tx.execute(q`select count(*) from ops_interventions`).then(
        () => 'allowed',
        (error: unknown) => String((error as { cause?: { message?: string } }).cause?.message ?? error),
      );
      expect(why).toMatch(/permission denied/);
    });
  });
});
