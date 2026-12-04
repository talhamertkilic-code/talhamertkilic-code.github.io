import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, describe, expect, it, vi } from 'vitest';

/**
 * The package, promise by promise.
 *
 * The pricing page makes promises in both directions: what a firm may not do
 * (a fifty-first client on Solo, a two hundred and first on Büro, a second seat
 * on Solo) and what it may (fifty clients on Solo and two hundred on Büro, not
 * one fewer; sending on every package; no ceiling at all on Partner). The
 * figures moved on 2026-10-05 (20261005150000): Solo sends now, Büro holds 200.
 * Either one broken is the package not doing what it says - the first gives
 * away what somebody else pays for, the second takes away what this firm paid
 * for. So each promise is tried here against the database, as the API's own
 * role where the API is the one asking, and the database has to keep it.
 *
 * Measured 2026-09-21, before 20260921120000: a Solo firm could connect a
 * sending mailbox; a deleted client could be brought back past the ceiling; an
 * opt-out could be undone; a firm at 50 of 50 was refused re-adding a client it
 * already had; a lapsed firm's client ceiling read as "unlimited"; and the
 * entitlement table carried five limits nothing enforced and a retired plan
 * with no ceilings at all.
 *
 * Every test runs in a transaction that is rolled back. Without a database the
 * suite skips rather than fails.
 */

vi.setConfig({ testTimeout: 90_000, hookTimeout: 60_000 });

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
const sql = url ? postgres(url, { max: 1, onnotice: () => {} }) : null;

afterAll(async () => {
  await sql?.end({ timeout: 5 });
});

type Tx = postgres.TransactionSql;
class Rollback extends Error {}

async function inRolledBackTx(body: (tx: Tx) => Promise<void>): Promise<void> {
  if (!sql) return;
  try {
    await sql.begin(async (tx) => {
      await body(tx as Tx);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

/**
 * A firm on `planKey`, agreement signed. Built on the owner connection, where
 * policies are off - triggers are not, so every limit below applies to setup
 * too, which is the point of some of these tests.
 */
async function firm(
  tx: Tx,
  planKey: string,
  subscription: { status: string; endsInDays: number | null } = { status: 'active', endsInDays: null },
): Promise<string> {
  const [org] = await tx`
    insert into organizations (slug, dpa_accepted_at)
    values (${`paket-${planKey}-${Math.random().toString(36).slice(2, 10)}`}, now())
    returning id
  `;
  const orgId = String(org?.['id']);
  await tx`
    insert into subscriptions (org_id, plan_id, status, current_period_end)
    select ${orgId}::uuid, id, ${subscription.status}::subscription_status,
           ${subscription.endsInDays === null ? null : new Date(Date.now() + subscription.endsInDays * 86_400_000)}
      from plans where key = ${planKey}
  `;
  return orgId;
}

async function person(tx: Tx, orgId: string, role: 'owner' | 'lawyer' | 'assistant'): Promise<string> {
  const tag = Math.random().toString(36).slice(2, 10);
  const [user] = await tx`
    insert into users (username, password_hash)
    values ('u' || substr(md5(${`paket-${role}-${tag}`}), 1, 24), 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk') returning id
  `;
  const userId = String(user?.['id']);
  await tx`
    insert into memberships (org_id, user_id, role)
    values (${orgId}::uuid, ${userId}::uuid, ${role}::membership_role)
  `;
  return userId;
}

/** `count` clients in one statement, as the owner. */
async function clients(tx: Tx, orgId: string, count: number, prefix = 'muvekkil'): Promise<void> {
  await tx`
    insert into recipients (org_id, email, segments, consent_source, unsubscribe_token)
    select ${orgId}::uuid, ${prefix} || '-' || n || '@probe.test', array['entrepreneur'], 'web_form',
           'tok-' || gen_random_uuid()
      from generate_series(1, ${count}) n
  `;
}

/** One client, the way the API adds one: an upsert that updates a known address. */
async function addClient(tx: Tx, orgId: string, email: string): Promise<void> {
  await tx`
    insert into recipients (org_id, email, segments, consent_source, unsubscribe_token)
    values (${orgId}::uuid, ${email}, array['investor'], 'web_form', ${`tok-${email}-${Math.random()}`})
    on conflict (org_id, email) do update
      set segments = excluded.segments, deleted_at = null
      where recipients.opted_out_at is null
  `;
}

/** Become the API for the rest of the transaction: its role, its firm, its caller. */
async function asApp(tx: Tx, orgId: string, actorUserId: string): Promise<void> {
  await tx`set local role mr_app`;
  await tx`select set_config('app.current_org_id', ${orgId}, true)`;
  await tx`select set_config('app.current_user_id', ${actorUserId}, true)`;
}

/** Something the database must refuse; returns how it said no. */
async function refused(tx: Tx, body: (sp: Tx) => Promise<unknown>): Promise<string> {
  try {
    await tx.savepoint(async (sp) => {
      await body(sp as Tx);
    });
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('the database allowed it');
}

async function activeClients(tx: Tx, orgId: string): Promise<number> {
  const [row] = await tx`select app.recipients_in_use(${orgId}::uuid) as n`;
  return Number(row?.['n']);
}

describe.skipIf(!sql)('the package, promise by promise', () => {
  it('only writes down limits something enforces, and no retired plan without ceilings', async () => {
    await inRolledBackTx(async (tx) => {
      const keys = await tx`select distinct key from plan_entitlements order by key`;
      expect(keys.map((k) => k['key'])).toEqual(['client_delivery.enabled', 'recipients.max', 'users.max']);

      const [retired] = await tx`select count(*)::int as n from plans where key = 'provisional'`;
      expect(retired?.['n']).toBe(0);

      const why = await refused(tx, (sp) => sp`
        insert into plan_entitlements (plan_id, key, value)
        select id, 'emails.daily', '{"kind":"numeric","value":100}'::jsonb from plans where key = 'buro'
      `);
      expect(why).toMatch(/plan_entitlements_key_is_enforced/);
    });
  });

  it('gives Solo fifty clients - the fiftieth, and not a fifty-first', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'solo');
      const owner = await person(tx, org, 'owner');
      await clients(tx, org, 49);

      await asApp(tx, org, owner);
      await addClient(tx, org, 'ellinci@probe.test');
      expect(await activeClients(tx, org)).toBe(50);

      const why = await refused(tx, (sp) => addClient(sp, org, 'elli-birinci@probe.test'));
      expect(why).toMatch(/müvekkil sınırına ulaşıldı \(50/);
    });
  });

  it('gives Büro two hundred clients - the two hundredth, and not one more', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'buro');
      const lawyer = await person(tx, org, 'lawyer');
      await clients(tx, org, 199);

      await asApp(tx, org, lawyer);
      await addClient(tx, org, 'iki-yuzuncu@probe.test');
      expect(await activeClients(tx, org)).toBe(200);

      const why = await refused(tx, (sp) => addClient(sp, org, 'iki-yuz-birinci@probe.test'));
      expect(why).toMatch(/müvekkil sınırına ulaşıldı \(200/);
    });
  });

  it('lets a client who unsubscribed free their place', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'solo');
      const lawyer = await person(tx, org, 'owner');
      await clients(tx, org, 50);
      await tx`
        update recipients set opted_out_at = now()
         where org_id = ${org}::uuid and email = 'muvekkil-1@probe.test'
      `;
      expect(await activeClients(tx, org)).toBe(49);

      await asApp(tx, org, lawyer);
      await addClient(tx, org, 'yerine-gelen@probe.test');
      expect(await activeClients(tx, org)).toBe(50);
      await refused(tx, (sp) => addClient(sp, org, 'bir-fazlasi@probe.test'));
    });
  });

  it('keeps an opt-out final, for the API and for everybody else', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'buro');
      const lawyer = await person(tx, org, 'lawyer');
      await clients(tx, org, 1);
      await tx`update recipients set opted_out_at = now() where org_id = ${org}::uuid`;

      const asOwner = await refused(tx, (sp) => sp`
        update recipients set opted_out_at = null where org_id = ${org}::uuid
      `);
      expect(asOwner).toMatch(/Abonelikten çıkan müvekkil listeye geri alınamaz/);

      await asApp(tx, org, lawyer);
      await refused(tx, (sp) => sp`update recipients set opted_out_at = null where org_id = ${org}::uuid`);
      // The API's own re-add path says no too: its upsert will not touch an opt-out.
      await addClient(tx, org, 'muvekkil-1@probe.test');
      const [row] = await tx`select opted_out_at from recipients where email = 'muvekkil-1@probe.test'`;
      expect(row?.['opted_out_at']).not.toBeNull();
    });
  });

  it('does not let a deleted client come back past the ceiling', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'solo');
      const lawyer = await person(tx, org, 'owner');
      await clients(tx, org, 50);
      await tx`
        update recipients set deleted_at = now()
         where org_id = ${org}::uuid and email = 'muvekkil-1@probe.test'
      `;

      await asApp(tx, org, lawyer);
      await addClient(tx, org, 'yeni@probe.test');
      expect(await activeClients(tx, org)).toBe(50);

      // The way round the limit this closes: clear the flag instead of inserting.
      const why = await refused(tx, (sp) => sp`
        update recipients set deleted_at = null
         where org_id = ${org}::uuid and email = 'muvekkil-1@probe.test'
      `);
      expect(why).toMatch(/müvekkil sınırına ulaşıldı/);
      // And the honest way: re-adding them, also refused while there is no room.
      await refused(tx, (sp) => addClient(sp, org, 'muvekkil-1@probe.test'));
    });
  });

  it('brings a deleted client back when there is room', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'buro');
      const lawyer = await person(tx, org, 'lawyer');
      await clients(tx, org, 10);
      await tx`update recipients set deleted_at = now() where org_id = ${org}::uuid and email = 'muvekkil-1@probe.test'`;

      await asApp(tx, org, lawyer);
      await addClient(tx, org, 'muvekkil-1@probe.test');
      expect(await activeClients(tx, org)).toBe(10);
    });
  });

  it('lets a firm at its limit re-add a client it already has - that is an edit, not a fifty-first', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'solo');
      const lawyer = await person(tx, org, 'owner');
      await clients(tx, org, 50);

      await asApp(tx, org, lawyer);
      await addClient(tx, org, 'muvekkil-7@probe.test');
      const [row] = await tx`select segments from recipients where email = 'muvekkil-7@probe.test'`;
      expect(row?.['segments']).toEqual(['investor']);
      expect(await activeClients(tx, org)).toBe(50);
    });
  });

  it('lets every package connect its own mailbox, and a lapsed firm none', async () => {
    await inRolledBackTx(async (tx) => {
      const solo = await firm(tx, 'solo');
      const soloOwner = await person(tx, solo, 'owner');
      const buro = await firm(tx, 'buro');
      const buroOwner = await person(tx, buro, 'owner');
      const lapsed = await firm(tx, 'buro', { status: 'trialing', endsInDays: -1 });
      const lapsedOwner = await person(tx, lapsed, 'owner');

      const mailbox = (sp: Tx, orgId: string) => sp`
        insert into email_accounts (org_id, email_address, smtp_host, smtp_port, smtp_security,
                                    smtp_username, smtp_password_ciphertext, token_key_version)
        values (${orgId}::uuid, ${`buro-${orgId}@probe.test`}, 'smtp.probe.test', 465, 'tls',
                ${`buro-${orgId}@probe.test`}, 'x', 1)
      `;

      // There is no handshake to begin any more - connecting a mailbox is one
      // authenticated PUT - so the package gate has one door rather than two.
      // Solo sends since 2026-10-05; what the gate still refuses is a firm
      // whose subscription is not live.
      await asApp(tx, solo, soloOwner);
      await mailbox(tx, solo);

      await tx`reset role`;
      await asApp(tx, buro, buroOwner);
      await mailbox(tx, buro);

      await tx`reset role`;
      await asApp(tx, lapsed, lapsedOwner);
      expect(await refused(tx, (sp) => mailbox(sp, lapsed))).toMatch(/Müvekkile gönderim şu an açık değil/);
    });
  });

  it('grants a lapsed firm nothing, and calls it nothing rather than unlimited', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'buro', { status: 'trialing', endsInDays: -1 });
      const [limits] = await tx`
        select app.org_entitlement_limit(${org}::uuid, 'recipients.max') as clients,
               app.org_has_entitlement(${org}::uuid, 'client_delivery.enabled') as sends,
               app.seat_limit(${org}::uuid) as seats
      `;
      expect(limits?.['clients']).toBe(0);
      expect(limits?.['sends']).toBe(false);
      // One seat stays, so the owner can still sign in and close or pay.
      expect(limits?.['seats']).toBe(1);

      // Even the owner connection, which no policy stops, meets the trigger.
      expect(await refused(tx, (sp) => clients(sp, org, 1))).toMatch(/müvekkil sınırına ulaşıldı \(0/);
    });
  });

  it('keeps Solo to the lawyer alone and Büro to six', async () => {
    await inRolledBackTx(async (tx) => {
      const solo = await firm(tx, 'solo');
      await person(tx, solo, 'owner');
      expect(await refused(tx, (sp) => person(sp, solo, 'lawyer'))).toMatch(/Solo paketi tek kullanıcılıdır/);

      const buro = await firm(tx, 'buro');
      for (let n = 0; n < 6; n += 1) await person(tx, buro, n === 0 ? 'owner' : 'lawyer');
      expect(await refused(tx, (sp) => person(sp, buro, 'assistant'))).toMatch(/kullanıcı sınırına ulaşıldı \(6/);
    });
  });

  /**
   * A trial moves only to a package that can hold the firm as it is
   * (20261005150000). Before it, a Büro trial with colleagues or with more
   * clients than Solo's fifty could move to Solo and sit above its own ceiling,
   * a state nobody chose and nothing reported.
   */
  it('lets a trial move to Solo only when the firm fits in it', async () => {
    await inRolledBackTx(async (tx) => {
      const trial = { status: 'trialing', endsInDays: 3 };

      // Fifty-one clients: refused, with the number to get under.
      const crowded = await firm(tx, 'buro', trial);
      const crowdedOwner = await person(tx, crowded, 'owner');
      await clients(tx, crowded, 51);
      await asApp(tx, crowded, crowdedOwner);
      const tooMany = await refused(tx, (sp) => sp`select * from app.choose_trial_plan(${crowdedOwner}::uuid, 'solo')`);
      expect(tooMany).toMatch(/50 ya da altında.*51 müvekkiliniz var/);
      await tx`reset role`;

      // A colleague: Solo is one seat.
      const team = await firm(tx, 'buro', trial);
      const teamOwner = await person(tx, team, 'owner');
      await person(tx, team, 'assistant');
      await asApp(tx, team, teamOwner);
      const tooManyPeople = await refused(tx, (sp) => sp`select * from app.choose_trial_plan(${teamOwner}::uuid, 'solo')`);
      expect(tooManyPeople).toMatch(/1 kullanıcılıktır.*2 kişi var/);
      await tx`reset role`;

      // Exactly fifty and alone: it fits, and the move goes through.
      const fits = await firm(tx, 'buro', trial);
      const fitsOwner = await person(tx, fits, 'owner');
      await clients(tx, fits, 50);
      await asApp(tx, fits, fitsOwner);
      const [moved] = await tx`select * from app.choose_trial_plan(${fitsOwner}::uuid, 'solo')`;
      expect(moved?.['plan_key']).toBe('solo');
      expect(await activeClients(tx, fits)).toBe(50);
    });
  });

  it('puts no ceiling on Partner - no clients or seats refused', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'partner');
      const [limits] = await tx`
        select app.org_entitlement_limit(${org}::uuid, 'recipients.max') as clients,
               app.seat_limit(${org}::uuid) as seats
      `;
      expect(limits?.['clients']).toBeNull();
      expect(limits?.['seats']).toBeNull();

      await clients(tx, org, 75);
      expect(await activeClients(tx, org)).toBe(75);
      for (let n = 0; n < 8; n += 1) await person(tx, org, n === 0 ? 'owner' : 'lawyer');
    });
  });
});
