import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createDatabase, type Database } from './client.js';
import { importClients, rowProblem, type ImportRow } from './client-import.js';

/**
 * A spreadsheet of clients, through the code that writes them.
 *
 * The rules for one client hold for each row of forty: consent recorded, opt-outs
 * never revived, the package ceiling kept - and kept for the whole file, so an
 * import either fits or writes nothing. Run against a real database, one rolled
 * back transaction per test.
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

async function firm(tx: Database, slug: string, plan: 'buro' | 'partner' | 'solo' = 'buro'): Promise<{ orgId: string; userId: string }> {
  const org = await tx.execute<{ id: string }>(sql`
    insert into organizations (slug, dpa_accepted_at) values (${slug}, now()) returning id
  `);
  const orgId = String(org[0]?.id);
  await tx.execute(sql`
    insert into subscriptions (org_id, plan_id, status)
    select ${orgId}::uuid, id, 'active' from plans where key = ${plan}
  `);
  const user = await tx.execute<{ id: string }>(sql`
    insert into users (id, username, password_hash)
    values (gen_random_uuid(), 'u' || substr(md5(${`probe-${slug}`}), 1, 24), 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk') returning id
  `);
  const userId = String(user[0]?.id);
  await tx.execute(sql`insert into memberships (org_id, user_id) values (${orgId}::uuid, ${userId}::uuid)`);
  return { orgId, userId };
}

const row = (email: string, extra: Partial<ImportRow> = {}): ImportRow => ({
  email,
  segments: ['investor'],
  ...extra,
});

async function count(tx: Database, orgId: string): Promise<number> {
  const rows = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from recipients where org_id = ${orgId}::uuid and deleted_at is null
  `);
  return Number(rows[0]?.n ?? 0);
}

describe('a row on its own', () => {
  it('names what is wrong with it', () => {
    expect(rowProblem(row('not-an-address'))).toMatch(/e-posta/);
    expect(rowProblem(row('a@b.co', { segments: [] }))).toMatch(/Segment yok/);
    expect(rowProblem(row('a@b.co', { segments: ['yatirimci'] }))).toMatch(/Tanınmayan segment/);
    expect(rowProblem(row('a@b.co', { licenses: ['avukat'] }))).toMatch(/tanınmayan lisans: avukat/);
    expect(rowProblem(row('a@b.co', { sectors: ['fintech_payments'], licenses: ['bank'] }))).toBeNull();
  });
});

describe.skipIf(!handles)('importing a client list', () => {
  it('previews without writing, then writes exactly what it previewed', async () => {
    await inRolledBackTx(async (tx) => {
      const { orgId, userId } = await firm(tx, 'probe-import-a');
      const rows = [
        row('bir@probe.test', { licenses: ['payment_institution'], sectors: ['fintech_payments'] }),
        row('iki@probe.test', { segments: ['entrepreneur'], language: 'en' }),
        row('BIR@probe.test'),
        row('bozuk-adres'),
      ];
      const base = { rows, consentSource: 'existing_client' as const, updateExisting: false, userId };

      const preview = await importClients(tx, orgId, { ...base, dryRun: true });
      expect(await count(tx, orgId)).toBe(0);
      expect(preview.rows.map((r) => r.outcome)).toEqual(['add', 'add', 'skip', 'skip']);
      expect(preview.rows[2]?.reasonTr).toMatch(/Dosyada daha önce/);

      const done = await importClients(tx, orgId, { ...base, dryRun: false });
      expect(done.added).toBe(2);
      expect(await count(tx, orgId)).toBe(2);

      const stored = await tx.execute<{ email: string; licenses: string[]; language: string; consent_source: string }>(sql`
        select email, licenses, language, consent_source::text from recipients
         where org_id = ${orgId}::uuid order by email
      `);
      expect(stored.map((r) => [r.email, r.licenses, r.language, r.consent_source])).toEqual([
        ['bir@probe.test', ['payment_institution'], 'tr', 'existing_client'],
        ['iki@probe.test', [], 'en', 'existing_client'],
      ]);

      // A creation record per client, each naming the declaration and the
      // batch, and never the address.
      const audit = await tx.execute<{ metadata: Record<string, unknown> }>(sql`
        select metadata from audit_log where org_id = ${orgId}::uuid and action = 'recipient.created'
      `);
      expect(audit).toHaveLength(2);
      expect(audit.every((a) => a.metadata['attested'] === true && a.metadata['via'] === 'import')).toBe(true);
      expect(new Set(audit.map((a) => a.metadata['batch'])).size).toBe(1);
      expect(JSON.stringify(audit)).not.toContain('@probe.test');
    });
  });

  /** A person's "stop" outranks a firm's spreadsheet. */
  it('never revives an address that opted out or is suppressed', async () => {
    await inRolledBackTx(async (tx) => {
      const { orgId, userId } = await firm(tx, 'probe-import-b');
      await tx.execute(sql`
        insert into recipients (org_id, email, segments, consent_source, unsubscribe_token, opted_out_at)
        values (${orgId}::uuid, 'ayrildi@probe.test', array['investor'], 'web_form', 'tok-ayrildi', now())
      `);
      await tx.execute(sql`
        insert into suppression_list (org_id, email_hash, reason)
        values (${orgId}::uuid, app.suppression_hash('dondu@probe.test'), 'hard_bounce')
      `);

      const result = await importClients(tx, orgId, {
        rows: [row('ayrildi@probe.test'), row('dondu@probe.test'), row('yeni@probe.test')],
        consentSource: 'written',
        updateExisting: true,
        dryRun: false,
        userId,
      });

      expect(result.rows.map((r) => r.outcome)).toEqual(['skip', 'skip', 'add']);
      const optedOut = await tx.execute<{ opted_out_at: string | null }>(sql`
        select opted_out_at from recipients where org_id = ${orgId}::uuid and email = 'ayrildi@probe.test'
      `);
      expect(optedOut[0]?.opted_out_at).not.toBeNull();
    });
  });

  it('leaves clients already on the list alone unless asked to update them', async () => {
    await inRolledBackTx(async (tx) => {
      const { orgId, userId } = await firm(tx, 'probe-import-c');
      const base = { consentSource: 'existing_client' as const, dryRun: false, userId };
      await importClients(tx, orgId, { ...base, rows: [row('var@probe.test')], updateExisting: false });

      const again = await importClients(tx, orgId, {
        ...base,
        rows: [row('var@probe.test', { licenses: ['bank'] })],
        updateExisting: false,
      });
      expect(again.rows[0]?.reasonTr).toBe('Zaten listede.');

      const updated = await importClients(tx, orgId, {
        ...base,
        rows: [row('var@probe.test', { licenses: ['bank'] })],
        updateExisting: true,
      });
      expect(updated.updated).toBe(1);
      const stored = await tx.execute<{ licenses: string[] }>(sql`
        select licenses from recipients where org_id = ${orgId}::uuid and email = 'var@probe.test'
      `);
      expect(stored[0]?.licenses).toEqual(['bank']);
    });
  });

  /** The ceiling holds for the whole file: all of it fits, or none of it is written. */
  it('refuses a file that would pass the package limit, and writes nothing', async () => {
    // Solo holds fifty and Büro two hundred since 2026-10-05; one over is refused
    // whole on either.
    for (const [plan, limit] of [['solo', 50], ['buro', 200]] as const) {
      await inRolledBackTx(async (tx) => {
        const { orgId, userId } = await firm(tx, `probe-import-d-${plan}`, plan);
        const rows = Array.from({ length: limit + 1 }, (_, i) => row(`m${i}@probe.test`));
        const base = { rows, consentSource: 'existing_client' as const, updateExisting: false, userId };

        const preview = await importClients(tx, orgId, { ...base, dryRun: true });
        expect(preview.limit).toBe(limit);
        expect(preview.overLimitBy).toBe(1);

        await expect(importClients(tx, orgId, { ...base, dryRun: false })).rejects.toThrow(/1 kişi aşıyor/);
        expect(await count(tx, orgId)).toBe(0);
      });
    }
  });

  it('says why a firm without client delivery cannot import', async () => {
    await inRolledBackTx(async (tx) => {
      // Every package sends since 2026-10-05; a lapsed firm is the one that does not.
      const { orgId, userId } = await firm(tx, 'probe-import-e', 'buro');
      await tx.execute(sql`update subscriptions set status = 'expired' where org_id = ${orgId}::uuid`);
      await expect(
        importClients(tx, orgId, {
          rows: [row('bir@probe.test')],
          consentSource: 'existing_client',
          updateExisting: false,
          dryRun: true,
          userId,
        }),
      ).rejects.toThrow(/Müvekkile gönderim şu an açık değil/);
    });
  });
});
