import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { acceptLegalDocument, currentLegalVersion } from './legal.js';
import { addClient, listClients } from './clients.js';
import { createDatabase, type Database } from './client.js';
import { currentContext, register } from './onboarding.js';
import { resolveMembership } from './auth.js';
import { listWatchedLaws, watchLaw } from './watched-laws.js';

/**
 * What the five days actually do, end to end, on the connection production uses.
 *
 * The user's own words for what this has to be true (2026-09-27): "5 günlük süre
 * bitince panelden atmalı kişi. Ödeme yapınca tekrar alır ve kaldığı yerden
 * devam eder... kişinin süresi bitince [artık] kullanamamalı." Three claims, and
 * each is a place a trial system commonly gets it wrong:
 *
 *   1. The lock is instantaneous - the moment `current_period_end` passes, not
 *      the next time a cron job gets around to writing `status = 'expired'`.
 *      `authenticate()` and the panel's own `GET /ben` must agree about this
 *      from the same authority, or one could show the panel open while the
 *      other refuses every request behind it.
 *   2. Nothing is deleted by lapsing. A client added on day two must still be
 *      there on day six.
 *   3. Paying resumes access immediately, with the same data - not a fresh
 *      start.
 *
 * `package-promises.live.test.ts` already proves a lapsed firm's *entitlement
 * limits* drop to zero rather than "unlimited". This proves the other half: the
 * liveness signal itself, computed identically by the door (`resolveMembership`,
 * which `authenticate()` calls) and by the panel's own read (`currentContext`,
 * which `GET /ben` calls) - and that existing rows survive the round trip.
 */

const PASSWORD_HASH = 'scrypt$65536$8$1$c2FsdC1mb3ItYS1wcm9iZQ$aGFzaC1mb3ItYS1wcm9iZS10ZXN0LW9ubHk';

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

/** Both personal texts, the way a real first day accepts them. */
async function acceptPersonalTexts(tx: Database, orgId: string, userId: string): Promise<void> {
  for (const document of ['kvkk_aydinlatma', 'kullanim_kosullari'] as const) {
    await acceptLegalDocument(tx, orgId, {
      userId,
      document,
      version: String(await currentLegalVersion(tx, document)),
      documentUrl: `https://mevzudar.test/yasal/${document}`,
      documentSha256: 'a'.repeat(64),
    });
  }
}

/**
 * Move the clock on a running trial without touching anything else.
 *
 * In seconds rather than days: a fractional day ("just barely lapsed") is
 * exactly the case worth proving, and `make_interval(days => ...)` refuses a
 * non-integer.
 */
async function backdatePeriodEnd(tx: Database, orgId: string, days: number): Promise<void> {
  await tx.execute(sql`
    update subscriptions
       set current_period_end = now() + make_interval(secs => ${Math.round(days * 86_400)})
     where org_id = ${orgId}::uuid
  `);
}

describe.skipIf(!handles)('what the five days do', () => {
  it('locks the instant the period ends, and both readers agree without a cron run', async () => {
    await inRolledBackTx(async (tx) => {
      const firm = await register(tx, {
        username: `probe-trial-${Date.now()}`,
        passwordHash: PASSWORD_HASH,
        recoveryCodeHash: PASSWORD_HASH,
        planKey: 'buro',
      });
      expect(firm.trialGranted).toBe(true);

      // Freshly registered: both the door and the panel see a live trial, and
      // they see the same end date - one authority, read twice.
      const fresh = await currentContext(tx, firm.userId);
      const freshDoor = await resolveMembership(tx, firm.userId);
      expect(fresh?.subscriptionLive).toBe(true);
      expect(freshDoor?.subscriptionLive).toBe(true);
      expect(fresh?.currentPeriodEnd?.getTime()).toBe(freshDoor?.periodEnd?.getTime());

      // The clock passes - no cron involved, `status` column untouched and
      // still reads 'trialing'. Only the timestamp moved into the past.
      await backdatePeriodEnd(tx, firm.orgId, -0.001);

      const lapsed = await currentContext(tx, firm.userId);
      const lapsedDoor = await resolveMembership(tx, firm.userId);
      expect(lapsed?.subscriptionStatus).toBe('trialing'); // the sweep never ran
      expect(lapsed?.subscriptionLive).toBe(false); // and it did not need to
      expect(lapsedDoor?.subscriptionLive).toBe(false);
    });
  });

  it('deletes nothing while locked, and picks up exactly where it left off once paid', async () => {
    await inRolledBackTx(async (tx) => {
      const firm = await register(tx, {
        username: `probe-trial-${Date.now()}`,
        passwordHash: PASSWORD_HASH,
        recoveryCodeHash: PASSWORD_HASH,
        planKey: 'buro',
      });
      await acceptPersonalTexts(tx, firm.orgId, firm.userId);
      await acceptLegalDocument(tx, firm.orgId, {
        userId: firm.userId,
        document: 'veri_isleme_sozlesmesi',
        version: String(await currentLegalVersion(tx, 'veri_isleme_sozlesmesi')),
        documentUrl: 'https://mevzudar.test/yasal/veri_isleme_sozlesmesi',
        documentSha256: 'b'.repeat(64),
      });

      // Real data, added the way the API adds it, while the trial is live.
      const client = await addClient(tx, firm.orgId, {
        email: `muvekkil-${Date.now()}@probe.test`,
        segments: ['investor'],
        topicInterests: [],
        sectors: [],
        licenses: [],
        language: 'tr',
        consentSource: 'existing_client',
        userId: firm.userId,
      });
      await watchLaw(tx, firm.orgId, { lawNumber: 6102, userId: firm.userId });

      expect(await currentContext(tx, firm.userId)).toMatchObject({ subscriptionLive: true });

      // The trial ends. The panel closes - proven above - but the rows do not
      // move: `authenticate()`'s 402 carries this exact promise in its own
      // text ("Büronuzun taslakları, takip listesi ve ayarları silinmedi").
      await backdatePeriodEnd(tx, firm.orgId, -1);
      expect(await currentContext(tx, firm.userId)).toMatchObject({ subscriptionLive: false });

      const whileLocked = await listClients(tx, firm.orgId);
      expect(whileLocked.clients.some((c) => c.id === client.id)).toBe(true);
      const watchedWhileLocked = await listWatchedLaws(tx, firm.orgId);
      expect(watchedWhileLocked.some((l) => l.lawNumber === 6102)).toBe(true);

      // Payment arrives: a subscription webhook would do exactly this - move
      // the status and push the period out. Nothing else changes.
      await tx.execute(sql`
        update subscriptions
           set status = 'active', current_period_end = now() + interval '30 days'
         where org_id = ${firm.orgId}::uuid
      `);

      const resumed = await currentContext(tx, firm.userId);
      expect(resumed?.subscriptionLive).toBe(true);
      expect(resumed?.subscriptionStatus).toBe('active');

      // The same rows, not new ones - "kaldığı yerden devam eder".
      const afterResume = await listClients(tx, firm.orgId);
      const resumedClient = afterResume.clients.find((c) => c.id === client.id);
      expect(resumedClient).toBeTruthy();
      expect(resumedClient?.email).toBe(client.email);
      const watchedAfterResume = await listWatchedLaws(tx, firm.orgId);
      expect(watchedAfterResume.some((l) => l.lawNumber === 6102)).toBe(true);
    });
  });

  /**
   * A grace period is still a lock waiting to happen, not an indefinite one.
   * `app.subscription_is_live` bounds `past_due` at fourteen days - a card that
   * failed and was never fixed must eventually close the door too.
   */
  it('lets a failed card through for its grace period and no longer', async () => {
    await inRolledBackTx(async (tx) => {
      const firm = await register(tx, {
        username: `probe-trial-${Date.now()}`,
        passwordHash: PASSWORD_HASH,
        recoveryCodeHash: PASSWORD_HASH,
        planKey: 'solo',
      });

      await tx.execute(sql`
        update subscriptions
           set status = 'past_due', current_period_end = now() - interval '10 days'
         where org_id = ${firm.orgId}::uuid
      `);
      expect((await currentContext(tx, firm.userId))?.subscriptionLive).toBe(true);

      await tx.execute(sql`
        update subscriptions set current_period_end = now() - interval '15 days'
         where org_id = ${firm.orgId}::uuid
      `);
      expect((await currentContext(tx, firm.userId))?.subscriptionLive).toBe(false);
    });
  });
});
