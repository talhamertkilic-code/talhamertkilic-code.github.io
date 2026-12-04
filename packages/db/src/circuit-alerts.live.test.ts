import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createDatabase, type Database } from './client.js';

/**
 * The circuit breaker tells somebody (20260914170000).
 *
 * It used to freeze a domain for a day and say nothing: every pass after that
 * met a politeness refusal, which is the system working, so the only signal was
 * the silence check days later. Against the real function, in a transaction
 * that is rolled back.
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

async function release(tx: Database, domain: string, succeeded: boolean): Promise<void> {
  await tx.execute(sql`select app.release_domain_lease(p_domain => ${domain}, p_succeeded => ${succeeded})`);
}

async function alertsFor(tx: Database, domain: string) {
  return [
    ...(await tx.execute<{
      severity: string;
      status: string;
      message_tr: string;
      occurrence_count: number;
      resolution_note_tr: string | null;
    }>(sql`
      select severity::text as severity, status::text as status, message_tr, occurrence_count, resolution_note_tr
        from operator_alerts where dedupe_key = ${`circuit:${domain}`}
    `)),
  ];
}

async function circuitOpenUntil(tx: Database, domain: string): Promise<unknown> {
  const rows = await tx.execute<{ until: unknown }>(sql`
    select circuit_open_until as until from domain_leases where domain = ${domain}
  `);
  return rows[0]?.until ?? null;
}

describe.skipIf(!url)('the circuit breaker', () => {
  it('raises one alert when a host has refused five times running, and closes it when it answers', async () => {
    await inRolledBackTx(async (tx) => {
      const domain = `devre-${randomUUID().slice(0, 8)}.example.test`;
      await tx.execute(sql`insert into domain_leases (domain) values (${domain})`);
      await tx.execute(sql`
        insert into fetch_attempts (domain, url, plan, strategy, http_status, failure_kind, duration_ms, identity_headers_sent)
        values (${domain}, ${`https://${domain}/liste`}, 'a', 'structured', 500, 'server_error', 12, true)
      `);

      for (let i = 0; i < 4; i += 1) await release(tx, domain, false);
      // Four is a bad morning, not yet a closed door.
      expect(await alertsFor(tx, domain)).toEqual([]);
      expect(await circuitOpenUntil(tx, domain)).toBeNull();

      await release(tx, domain, false);
      const [alert] = await alertsFor(tx, domain);
      expect(await circuitOpenUntil(tx, domain)).not.toBeNull();
      expect(alert).toMatchObject({ severity: 'p2', status: 'open', occurrence_count: 1 });
      expect(alert!.message_tr).toContain('art arda 5 istek başarısız oldu');
      expect(alert!.message_tr).toContain('kurum sunucusu hata veriyor');
      expect(alert!.message_tr).toContain('24 saat');

      // A request that was in flight when the circuit opened adds nothing.
      await release(tx, domain, false);
      expect((await alertsFor(tx, domain))[0]!.occurrence_count).toBe(1);

      // The host answers: the circuit closes, and so does the alert.
      await release(tx, domain, true);
      expect(await circuitOpenUntil(tx, domain)).toBeNull();
      const [closed] = await alertsFor(tx, domain);
      expect(closed!.status).toBe('resolved');
      expect(closed!.resolution_note_tr).toContain('Site yeniden cevap veriyor');
    });
  });

  it('names the sources that live on the host', async () => {
    await inRolledBackTx(async (tx) => {
      const domain = 'resmigazete.gov.tr';
      await tx.execute(sql`
        insert into domain_leases (domain) values (${domain})
        on conflict (domain) do update set consecutive_failures = 0, circuit_open_until = null
      `);
      for (let i = 0; i < 5; i += 1) await release(tx, domain, false);
      const [alert] = await alertsFor(tx, domain);
      expect(alert!.message_tr.startsWith('Resmî Gazete (resmigazete.gov.tr)')).toBe(true);
    });
  });

  it('says nothing about a host that fails and recovers in between', async () => {
    await inRolledBackTx(async (tx) => {
      const domain = `devre-${randomUUID().slice(0, 8)}.example.test`;
      await tx.execute(sql`insert into domain_leases (domain) values (${domain})`);
      for (let round = 0; round < 3; round += 1) {
        for (let i = 0; i < 4; i += 1) await release(tx, domain, false);
        await release(tx, domain, true);
      }
      expect(await alertsFor(tx, domain)).toEqual([]);
    });
  });
});
