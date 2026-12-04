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

/**
 * Whether it is between 00:00 and 06:00 in Istanbul right now.
 *
 * The lease is closed in those hours whatever asks (20260919160000), so a test
 * that needs a lease granted cannot pass at three in the morning - and should
 * not be made to by a switch that would work in production too. Run at night,
 * the tests below make way for the one that checks the night.
 */
function quietNow(): boolean {
  const hour = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Istanbul',
    hour: '2-digit',
    hourCycle: 'h23',
  }).format(new Date());
  return Number(hour) < 6;
}

describe.skipIf(!url || !quietNow())('the lease at night', () => {
  it('refuses every domain, frozen or not', async () => {
    await inRolledBackTx(async (tx) => {
      const domain = `gece-${randomUUID().slice(0, 8)}.example.test`;
      const rows = await tx.execute<{ ok: boolean }>(sql`
        select app.acquire_domain_lease(${domain}, 'test', interval '0 seconds', 1000) as ok
      `);
      expect(rows[0]?.ok).toBe(false);
    });
  });
});

/**
 * A frozen door that can still be knocked on (20260918170000).
 *
 * kik.gov.tr answered 404 five times in an hour on 2026-09-18 and recovered by
 * the same evening. The breaker had frozen it for twenty-four hours, and the
 * rule that closes a breaker is "the first successful request" - which a frozen
 * domain cannot make. The freeze fed itself: an hour of the institution's
 * trouble would have cost us a working day of publications.
 */
describe.skipIf(!url || quietNow())('the circuit breaker, half open', () => {
  async function lease(tx: Database, domain: string): Promise<boolean> {
    const rows = await tx.execute<{ ok: boolean }>(sql`
      select app.acquire_domain_lease(${domain}, 'test', interval '0 seconds', 1000) as ok
    `);
    return rows[0]?.ok === true;
  }

  async function state(tx: Database, domain: string) {
    const rows = await tx.execute<Record<string, unknown>>(sql`
      select circuit_open_until, circuit_probe_at, circuit_probes
        from domain_leases where domain = ${domain}
    `);
    return rows[0] ?? {};
  }

  it('refuses while the rest lasts, then allows exactly one request', async () => {
    await inRolledBackTx(async (tx) => {
      const domain = `yarim-${randomUUID().slice(0, 8)}.example.test`;
      await tx.execute(sql`insert into domain_leases (domain) values (${domain})`);
      for (let i = 0; i < 5; i += 1) await release(tx, domain, false);

      // Frozen, and the first refusal is what schedules the knock.
      expect(await lease(tx, domain)).toBe(false);
      const scheduled = await state(tx, domain);
      expect(scheduled['circuit_probe_at']).not.toBeNull();

      // Still resting.
      expect(await lease(tx, domain)).toBe(false);

      // The rest is over.
      await tx.execute(sql`
        update domain_leases set circuit_probe_at = now() - interval '1 minute'
         where domain = ${domain}
      `);
      expect(await lease(tx, domain)).toBe(true);

      // And exactly one: taking the probe books the next one further out, so a
      // second worker arriving a second later finds nothing to take.
      expect(await lease(tx, domain)).toBe(false);
      const after = await state(tx, domain);
      expect(Number(after['circuit_probes'])).toBe(1);
    });
  });

  it('opens the door for good when the probe is answered', async () => {
    await inRolledBackTx(async (tx) => {
      const domain = `yarim-${randomUUID().slice(0, 8)}.example.test`;
      await tx.execute(sql`insert into domain_leases (domain) values (${domain})`);
      for (let i = 0; i < 5; i += 1) await release(tx, domain, false);
      await lease(tx, domain);
      await tx.execute(sql`
        update domain_leases set circuit_probe_at = now() - interval '1 minute'
         where domain = ${domain}
      `);
      expect(await lease(tx, domain)).toBe(true);

      // The institution answers. That is the whole reason the probe went out.
      await release(tx, domain, true);
      const open = await state(tx, domain);
      expect(open['circuit_open_until']).toBeNull();
      expect(open['circuit_probe_at']).toBeNull();
      expect(Number(open['circuit_probes'])).toBe(0);
      expect(await lease(tx, domain)).toBe(true);
    });
  });

  it('waits longer each time a probe is refused', async () => {
    await inRolledBackTx(async (tx) => {
      const rows = await tx.execute<Record<string, unknown>>(sql`
        select app.circuit_probe_delay(0) as first,
               app.circuit_probe_delay(1) as second,
               app.circuit_probe_delay(4) as fifth,
               app.circuit_probe_delay(20) as later
      `);
      const r = rows[0] ?? {};
      // 30 min, 1 h, then a ceiling: a dead endpoint is asked eight times a day
      // rather than once every four minutes, and never more often than that.
      expect(String(r['first'])).toContain('30');
      expect(String(r['second'])).toContain('01:00');
      expect(String(r['fifth'])).toBe(String(r['later']));
    });
  });
});
