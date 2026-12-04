import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { PLANS, TRIAL } from './product';

/**
 * What the pricing page prints, against what the database enforces.
 *
 * `plan.test.ts` pins the page to the entitlement rows "as they stood on
 * 2026-09-13" - numbers copied by hand, which is exactly how a page and a
 * database drift apart: change a limit in a migration and that test still
 * passes. This one reads the rows themselves. If the page says six seats and
 * the database enforces five, or the page says fifty clients and a migration
 * makes it forty, it fails - in whichever direction the two disagree.
 *
 * `package-promises.live.test.ts` (packages/db) proves the database keeps each
 * limit; this proves the limits are the ones the page promises. Between them:
 * what the package says is what the package does.
 *
 * Needs a database; skips without one.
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
const sql = url ? postgres(url, { max: 1, onnotice: () => {} }) : null;

afterAll(async () => {
  await sql?.end({ timeout: 5 });
});

class Rollback extends Error {}

describe.skipIf(!sql)('the pricing page, against the database', () => {
  it('prints the seats, the client ceiling and the client line the database enforces', async () => {
    const rows = await sql!<{ plan: string; key: string; value: unknown }[]>`
      select p.key as plan, e.key, e.value -> 'value' as value
        from plan_entitlements e join plans p on p.id = e.plan_id
    `;
    const inDatabase = (plan: string, key: string) => rows.find((r) => r.plan === plan && r.key === key)?.value;

    for (const plan of PLANS) {
      expect({ plan: plan.key, seats: inDatabase(plan.key, 'users.max') }).toEqual({
        plan: plan.key,
        seats: plan.seats,
      });
      expect({ plan: plan.key, clients: inDatabase(plan.key, 'recipients.max') }).toEqual({
        plan: plan.key,
        clients: plan.clientLimit,
      });
      expect({ plan: plan.key, sends: inDatabase(plan.key, 'client_delivery.enabled') }).toEqual({
        plan: plan.key,
        sends: plan.clientDelivery,
      });
    }
  });

  it('sells what the page sells, and quotes what the page quotes', async () => {
    const plans = await sql!<{ key: string; mode: string }[]>`select key, pricing_mode::text as mode from plans`;
    // No plan in the database that the page does not show: a hidden package is a
    // package nobody priced.
    expect(plans.map((p) => p.key).sort()).toEqual(PLANS.map((p) => p.key).sort());
    for (const plan of PLANS) {
      const mode = plans.find((p) => p.key === plan.key)?.mode;
      expect({ plan: plan.key, quoted: mode === 'contact' }).toEqual({
        plan: plan.key,
        quoted: plan.monthlyMinor === null,
      });
    }
  });

  it('opens the trial the page advertises: its length, on its packages only', async () => {
    const trialPlans = PLANS.filter((p) => p.trialDays !== null).map((p) => p.key);
    try {
      await sql!.begin(async (tx) => {
        for (const plan of PLANS) {
          const username = `probe-page-${plan.key}`;
          const attempt = tx.savepoint(async (sp) => {
            const [row] = await sp`
              select * from app.register(
                ${username},
                'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk',
                NULL, ${plan.key})
            `;
            const [sub] = await sp`
              select extract(epoch from (current_period_end - current_period_start)) / 86400 as days
                from subscriptions where org_id = ${String(row?.['org_id'])}::uuid
            `;
            return Math.round(Number(sub?.['days']));
          });

          if (trialPlans.includes(plan.key)) {
            expect({ plan: plan.key, days: await attempt }).toEqual({ plan: plan.key, days: TRIAL.days });
          } else {
            // Partner is a conversation: there is no trial of it to open.
            await expect(attempt).rejects.toThrow(/solo or buro/i);
          }
        }
        throw new Rollback();
      });
    } catch (error) {
      if (!(error instanceof Rollback)) throw error;
    }
  });
});
