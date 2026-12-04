import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createDatabase, type Database } from './client.js';
import { operationsSnapshot } from './operations.js';

/**
 * The operations view tells a closed door from a changed page.
 *
 * "attempts 12, failures 12" used to be all an operator could see of a source
 * that was refusing us. The view now says what kind of refusal, when we last
 * read it successfully and how far the domain has been slowed down - against
 * the real query, in a transaction that is rolled back.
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

async function attempt(
  tx: Database,
  sourceId: string,
  domain: string,
  path: string,
  status: number | null,
  kind: string | null,
  minutesAgo: number,
): Promise<void> {
  await tx.execute(sql`
    insert into fetch_attempts (source_id, domain, url, plan, strategy, http_status, failure_kind, duration_ms, identity_headers_sent, attempted_at)
    values (${sourceId}::uuid, ${domain}, ${`https://${domain}${path}`}, 'a', 'structured', ${status},
            ${kind}::fetch_failure_kind, 10, true, now() - make_interval(mins => ${minutesAgo}))
  `);
}

describe.skipIf(!url)('the operations view', () => {
  it('says what kind of failure, when we last read the source and how far we slowed down', async () => {
    await inRolledBackTx(async (tx) => {
      const tag = randomUUID().slice(0, 8);
      const domain = `engel-${tag}.example.test`;
      const key = `engel-${tag}`;
      const [source] = await tx.execute<{ id: string }>(sql`
        insert into sources (key, name_tr, domain, channel, default_audience, topics, schedule_seed)
        values (${key}, 'Engel Testi', ${domain}, 'structured', 'all', array['test'], '[]'::jsonb)
        returning id::text
      `);
      const sourceId = String(source?.id);
      await tx.execute(sql`
        insert into domain_leases (domain, delay_multiplier, consecutive_failures) values (${domain}, 2.0, 3)
      `);

      // Read fine three hours ago, then the door closed: two 403s, a WAF page
      // that answered 200 and parsed empty. The robots.txt fetched in between
      // says nothing about whether the source can be read.
      await attempt(tx, sourceId, domain, '/liste', 200, null, 180);
      await attempt(tx, sourceId, domain, '/liste', 403, 'forbidden', 60);
      await attempt(tx, sourceId, domain, '/robots.txt', 200, null, 50);
      await attempt(tx, sourceId, domain, '/liste', 403, 'forbidden', 40);
      await attempt(tx, sourceId, domain, '/liste', 200, 'empty_parse', 20);

      const snapshot = await operationsSnapshot(tx);
      const row = snapshot.sources.find((s) => s.key === key);

      expect(row?.domain).toBe(domain);
      expect(row?.attempts24h).toBe(5);
      expect(row?.failures24h).toBe(3);
      expect(row?.failureKinds24h).toEqual({ forbidden: 2, empty_parse: 1 });
      expect(row?.lastFailure?.kind).toBe('empty_parse');
      expect(row?.lastFailure?.httpStatus).toBe(200);
      // The success is the content request three hours ago, not the robots file.
      const sinceSuccess = Date.now() - (row?.lastSuccessAt?.getTime() ?? 0);
      expect(sinceSuccess).toBeGreaterThan(170 * 60_000);
      expect(sinceSuccess).toBeLessThan(190 * 60_000);
      expect(row?.delayMultiplier).toBe(2);
      expect(row?.consecutiveFailures).toBe(3);
    });
  });

  it('says what the database itself is doing: failed scheduled jobs and stuck sessions', async () => {
    await inRolledBackTx(async (tx) => {
      const snapshot = await operationsSnapshot(tx);
      const db = snapshot.system.database;
      expect(Array.isArray(db.cronFailures24h)).toBe(true);
      for (const failure of db.cronFailures24h) {
        expect(failure.job).not.toBe('');
        expect(failure.failures).toBeGreaterThan(0);
      }
      expect(Number.isInteger(db.longQueries)).toBe(true);
      expect(Number.isInteger(db.idleInTransaction)).toBe(true);
      expect(Number.isInteger(db.waitingOnLock)).toBe(true);
    });
  });

  it('reports a source never read successfully as such, and a calm domain as unslowed', async () => {
    await inRolledBackTx(async (tx) => {
      const tag = randomUUID().slice(0, 8);
      const domain = `sessiz-${tag}.example.test`;
      const key = `sessiz-${tag}`;
      await tx.execute(sql`
        insert into sources (key, name_tr, domain, channel, default_audience, topics, schedule_seed)
        values (${key}, 'Sessiz Test', ${domain}, 'structured', 'all', array['test'], '[]'::jsonb)
      `);

      const snapshot = await operationsSnapshot(tx);
      const row = snapshot.sources.find((s) => s.key === key);

      expect(row?.lastSuccessAt).toBeNull();
      expect(row?.lastFailure).toBeNull();
      expect(row?.failureKinds24h).toEqual({});
      expect(row?.delayMultiplier).toBe(1);
      expect(row?.consecutiveFailures).toBe(0);
    });
  });
});
