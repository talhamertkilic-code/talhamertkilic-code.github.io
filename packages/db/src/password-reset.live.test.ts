import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  issuePasswordResetCode,
  passwordResetCodeFor,
  recordPasswordResetCodeFailure,
  requestPasswordReset,
  setPassword,
  spendPasswordResetCode,
} from './auth.js';
import { createDatabase, type Database } from './client.js';
import { setNotificationPreference } from './notifications.js';
import { register } from './onboarding.js';

/**
 * The mailed reset code, against the real functions (`20261005100000`).
 *
 * Unit tests fake the database, and the database is where every rule here
 * lives: the per-account caps, the code's lifetime, five tries, compare-and-set
 * spending, a queue payload with nothing but an id. A fake would confirm the
 * test's own idea of those rules - this runs them.
 *
 * It also pins the bug found while building this: `setNotificationPreference`
 * accepted `notifyEmail` and never wrote it. The address could not be saved, so
 * a reset code could never have been sent. The other live tests set the column
 * with raw SQL, which is exactly why none of them noticed.
 *
 * Everything runs in a transaction that is rolled back. `now()` is fixed inside
 * a transaction, so "a minute later" and "fifteen minutes ago" are made by
 * moving the stored timestamps, not by waiting.
 */

// Shaped like a real scrypt hash; only the prefix is checked by the database.
const HASH_A = 'scrypt$65536$8$1$c2FsdC1h$aGFzaC1h';
const HASH_B = 'scrypt$65536$8$1$c2FsdC1i$aGFzaC1i';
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

async function firm(tx: Database, address: string | null) {
  const username = `probe-reset-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const membership = await register(tx, {
    username,
    passwordHash: PASSWORD_HASH,
    recoveryCodeHash: PASSWORD_HASH,
    planKey: 'solo',
  });
  if (address !== null) {
    await setNotificationPreference(tx, membership.orgId, membership.userId, { notifyEmail: address });
  }
  return { ...membership, username };
}

/** Pretend the last request was long enough ago for the per-minute cap. */
async function aMinuteLater(tx: Database, userId: string): Promise<void> {
  await tx.execute(sql`
    update password_reset_codes set requested_at = requested_at - interval '2 minutes'
     where user_id = ${userId}::uuid
  `);
}

describe.skipIf(!url)('a password reset code by mail (live)', () => {
  it('saves, trims and removes the notification address it is given', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, null);
      const saved = await setNotificationPreference(tx, f.orgId, f.userId, {
        notifyEmail: '  avukat@probe.test ',
      });
      expect(saved?.notifyEmail).toBe('avukat@probe.test');

      const untouched = await setNotificationPreference(tx, f.orgId, f.userId, { cadence: 'off' });
      expect(untouched?.notifyEmail).toBe('avukat@probe.test');

      const removed = await setNotificationPreference(tx, f.orgId, f.userId, { notifyEmail: '' });
      expect(removed?.notifyEmail).toBeNull();
    });
  });

  it('queues an id only, and only for a member who gave an address', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, 'avukat@probe.test');
      const silent = await firm(tx, null);

      expect(await requestPasswordReset(tx, f.username.toUpperCase())).toBe(true);
      expect(await requestPasswordReset(tx, silent.username)).toBe(false);
      expect(await requestPasswordReset(tx, 'kimse-boyle-bir-ad-almadi')).toBe(false);

      const queued = await tx.execute<{ message: Record<string, unknown> }>(sql`
        select message from pgmq.q_notify
         where message->>'job' = 'password-reset-code' and message->>'user_id' = ${f.userId}
      `);
      expect(queued).toHaveLength(1);
      expect(Object.keys(queued[0]!.message).sort()).toEqual(['job', 'user_id']);
      expect(JSON.stringify(queued[0]!.message)).not.toContain('@');
    });
  });

  it('allows one request a minute and five a day per account', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, 'avukat@probe.test');

      expect(await requestPasswordReset(tx, f.username)).toBe(true);
      expect(await requestPasswordReset(tx, f.username)).toBe(false);

      for (let i = 2; i <= 5; i += 1) {
        await aMinuteLater(tx, f.userId);
        expect(await requestPasswordReset(tx, f.username)).toBe(true);
      }
      await aMinuteLater(tx, f.userId);
      expect(await requestPasswordReset(tx, f.username)).toBe(false);

      // A day later the window starts again.
      await tx.execute(sql`
        update password_reset_codes set window_started_at = window_started_at - interval '25 hours'
         where user_id = ${f.userId}::uuid
      `);
      expect(await requestPasswordReset(tx, f.username)).toBe(true);
    });
  });

  it('issues to the member’s own address, and refuses a stale request', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, 'avukat@probe.test');

      // Nothing was asked for: nothing to issue.
      expect(await issuePasswordResetCode(tx, { userId: f.userId, codeHash: HASH_A })).toBeNull();

      await requestPasswordReset(tx, f.username);
      expect(await issuePasswordResetCode(tx, { userId: f.userId, codeHash: HASH_A })).toBe('avukat@probe.test');
      expect(await passwordResetCodeFor(tx, f.username)).toEqual({ userId: f.userId, codeHash: HASH_A });

      await expect(
        issuePasswordResetCode(tx, { userId: f.userId, codeHash: '12345678' }),
      ).rejects.toThrow();
    });

    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, 'avukat@probe.test');
      await requestPasswordReset(tx, f.username);
      await tx.execute(sql`
        update password_reset_codes set requested_at = requested_at - interval '20 minutes'
         where user_id = ${f.userId}::uuid
      `);
      expect(await issuePasswordResetCode(tx, { userId: f.userId, codeHash: HASH_A })).toBeNull();
    });

    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, 'avukat@probe.test');
      await requestPasswordReset(tx, f.username);
      await setNotificationPreference(tx, f.orgId, f.userId, { notifyEmail: '' });
      expect(await issuePasswordResetCode(tx, { userId: f.userId, codeHash: HASH_A })).toBeNull();
      expect(await passwordResetCodeFor(tx, f.username)).toBeNull();
    });
  });

  it('ends a code on the fifth wrong try, and a stale hash counts nothing', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, 'avukat@probe.test');
      await requestPasswordReset(tx, f.username);
      await issuePasswordResetCode(tx, { userId: f.userId, codeHash: HASH_A });

      // A failure recorded against a code that is no longer the live one is ignored.
      await recordPasswordResetCodeFailure(tx, { userId: f.userId, expectedHash: HASH_B });

      for (let i = 1; i <= 4; i += 1) {
        await recordPasswordResetCodeFailure(tx, { userId: f.userId, expectedHash: HASH_A });
        expect(await passwordResetCodeFor(tx, f.username)).not.toBeNull();
      }
      await recordPasswordResetCodeFailure(tx, { userId: f.userId, expectedHash: HASH_A });
      expect(await passwordResetCodeFor(tx, f.username)).toBeNull();
      expect(await spendPasswordResetCode(tx, { userId: f.userId, expectedHash: HASH_A })).toBe(false);

      // Wrong tries never touch sign-in.
      const [user] = await tx.execute<{ sign_in_failures: number; locked_until: string | null }>(sql`
        select sign_in_failures, locked_until from users where id = ${f.userId}::uuid
      `);
      expect(user?.sign_in_failures).toBe(0);
      expect(user?.locked_until).toBeNull();
    });
  });

  it('spends a code once, keeps the recovery code, and ends every session', async () => {
    await inRolledBackTx(async (tx) => {
      const f = await firm(tx, 'avukat@probe.test');
      await requestPasswordReset(tx, f.username);
      await issuePasswordResetCode(tx, { userId: f.userId, codeHash: HASH_A });

      expect(await spendPasswordResetCode(tx, { userId: f.userId, expectedHash: HASH_B })).toBe(false);
      expect(await spendPasswordResetCode(tx, { userId: f.userId, expectedHash: HASH_A })).toBe(true);
      expect(await spendPasswordResetCode(tx, { userId: f.userId, expectedHash: HASH_A })).toBe(false);
      expect(await passwordResetCodeFor(tx, f.username)).toBeNull();

      await tx.execute(sql`
        insert into auth_sessions (user_id, token_hash, expires_at)
        values (${f.userId}::uuid, ${`probe-${f.userId}`}, now() + interval '1 day')
      `);
      await setPassword(tx, { userId: f.userId, passwordHash: PASSWORD_HASH, reason: 'reset_code_used' });

      const [user] = await tx.execute<{ recovery_code_hash: string | null }>(sql`
        select recovery_code_hash from users where id = ${f.userId}::uuid
      `);
      expect(user?.recovery_code_hash).toBe(PASSWORD_HASH);

      const open = await tx.execute(sql`
        select 1 from auth_sessions where user_id = ${f.userId}::uuid and revoked_at is null
      `);
      expect(open).toHaveLength(0);

      const audit = await tx.execute<{ action: string }>(sql`
        select action from audit_log where subject_id = ${f.userId}::uuid
           and action in ('auth.password_reset_code_sent', 'auth.password_changed')
      `);
      expect(audit.map((row) => row.action).sort()).toEqual([
        'auth.password_changed',
        'auth.password_reset_code_sent',
      ]);
    });
  });

  it('is closed to the API role', async () => {
    if (!handles) return;
    const [grants] = await handles.owner.execute<{ table_privilege: boolean; fn_privilege: boolean }>(sql`
      select
        has_table_privilege('mr_app', 'public.password_reset_codes', 'select') as table_privilege,
        has_function_privilege('mr_app', 'app.request_password_reset(text)', 'execute') as fn_privilege
    `);
    expect(grants?.table_privilege).toBe(false);
    expect(grants?.fn_privilege).toBe(false);
  });
});
