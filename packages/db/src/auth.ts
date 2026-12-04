import { sql } from 'drizzle-orm';
import type { LegalDocument, MembershipRole } from '@mr/core';
import { withTenant, type Database } from './client.js';

/**
 * Registering, signing in, and everything that ends a session.
 *
 * Every function here goes through a SECURITY DEFINER function rather than a
 * query this module shapes, and that is not ceremony: `users.password_hash`,
 * `users.recovery_code_hash` and every row of `auth_sessions` are credentials,
 * and mr_app holds no privilege on any of them. The functions are the only door,
 * and each one decides what it is willing to hand back.
 *
 * The one that looks wrong and is not: `beginSignIn` returns a password hash to
 * the application. It has to - scrypt is not in PostgreSQL and pgcrypto does not
 * offer it - and the split is what keeps the lockout on the database's side,
 * where an attacker rotating source addresses cannot get past it.
 */

export interface ResolvedMembership {
  userId: string;
  orgId: string;
  role: MembershipRole;
  username: string;
  /** The package the firm is on, whether or not it is paying for it. */
  planKey: string;
  subscriptionStatus: string;
  periodEnd: Date | null;
  /**
   * Whether the firm may use the product right now.
   *
   * Answered by `app.subscription_is_live` in the same round trip as the
   * membership, which is what lets the API refuse a lapsed firm by default
   * rather than at whichever call sites somebody remembered.
   */
  subscriptionLive: boolean;
  /** Texts this person has not accepted the current version of. Empty is the happy path. */
  pendingLegal: LegalDocument[];
  /** When the password last changed; an access token issued before it is refused. */
  passwordUpdatedAt: Date;
}

/**
 * Which firm does this authenticated subject belong to?
 *
 * The tenant is looked up here, never read from a token claim. A tenant id a
 * client can put in a JWT is a tenant id a client can choose, and the whole
 * isolation model depends on this value being one we found.
 */
export async function resolveMembership(
  db: Database,
  userId: string,
): Promise<ResolvedMembership | null> {
  const rows = await db.execute<{
    user_id: string;
    org_id: string;
    role: MembershipRole;
    username: string;
    plan_key: string;
    subscription_status: string;
    period_end: string | null;
    subscription_live: boolean;
    pending_legal: string[] | null;
    password_updated_at: string;
  }>(sql`select * from app.resolve_membership(${userId}::uuid)`);

  const row = rows[0];
  return row
    ? {
        userId: row.user_id,
        orgId: row.org_id,
        role: row.role,
        username: row.username,
        planKey: row.plan_key,
        subscriptionStatus: row.subscription_status,
        periodEnd: row.period_end ? new Date(row.period_end) : null,
        subscriptionLive: row.subscription_live,
        pendingLegal: (row.pending_legal ?? []) as LegalDocument[],
        passwordUpdatedAt: new Date(row.password_updated_at),
      }
    : null;
}

/**
 * When this user's password last changed, for the two endpoints that verify a
 * token without `resolveMembership` (`20261005140000`). Null: no such user.
 */
export async function passwordChangedAt(db: Database, userId: string): Promise<Date | null> {
  const rows = await db.execute<{ changed_at: string | null }>(sql`
    select app.password_changed_at(${userId}::uuid) as changed_at
  `);
  const value = rows[0]?.changed_at;
  return value ? new Date(value) : null;
}

export interface SignInCandidate {
  userId: string;
  /** Null for an account that does not exist, so both paths cost the same work. */
  passwordHash: string | null;
  lockedUntil: Date | null;
}

/**
 * Look up what a sign-in attempt needs, without deciding anything.
 *
 * Returns null only when there is no such account. The caller must still hash
 * the submitted password in that case (`burnPasswordTime`), or the time the
 * request takes answers "is this username registered?".
 */
export async function beginSignIn(
  db: Database,
  username: string,
): Promise<SignInCandidate | null> {
  const rows = await db.execute<{
    user_id: string;
    password_hash: string | null;
    locked_until: string | null;
  }>(sql`select * from app.begin_sign_in(${username})`);

  const row = rows[0];
  if (!row) return null;
  return {
    userId: row.user_id,
    passwordHash: row.password_hash,
    lockedUntil: row.locked_until ? new Date(row.locked_until) : null,
  };
}

/** A wrong password. Counted per account; an unknown name updates nothing. */
export async function recordFailedSignIn(db: Database, username: string): Promise<void> {
  await db.execute(sql`select app.sign_in_failed(${username})`);
}

/** The right password: the failure counter resets and a session begins. */
export async function startSession(
  db: Database,
  input: { userId: string; refreshTokenHash: string; expiresAt: Date },
): Promise<string> {
  const rows = await db.execute<{ id: string }>(sql`
    select app.sign_in_succeeded(
      ${input.userId}::uuid, ${input.refreshTokenHash}, ${input.expiresAt.toISOString()}::timestamptz
    ) as id
  `);
  const id = rows[0]?.id;
  if (!id) throw new Error('sign_in_succeeded returned no session');
  return id;
}

export interface RotationResult {
  userId: string;
  /**
   * The presented token had already been spent.
   *
   * Two parties hold it and there is no way from here to tell which is the
   * owner, so every session on the account is revoked. Blunt, and the only
   * answer that does not guess.
   */
  reuseDetected: boolean;
}

/** Spend a refresh token and issue its successor. Null means it was not usable. */
export async function rotateSession(
  db: Database,
  input: { oldTokenHash: string; newTokenHash: string; expiresAt: Date },
): Promise<RotationResult | null> {
  const rows = await db.execute<{ user_id: string; reuse_detected: boolean }>(sql`
    select * from app.rotate_session(
      ${input.oldTokenHash}, ${input.newTokenHash}, ${input.expiresAt.toISOString()}::timestamptz
    )
  `);
  const row = rows[0];
  return row ? { userId: row.user_id, reuseDetected: row.reuse_detected } : null;
}

/** Signing out. Idempotent: an unknown token reaches the same state. */
export async function revokeSession(db: Database, tokenHash: string): Promise<boolean> {
  const rows = await db.execute<{ ok: boolean }>(sql`
    select app.revoke_session(${tokenHash}) as ok
  `);
  return rows[0]?.ok === true;
}

/**
 * Set a password and end every session.
 *
 * Both, always. A password is changed either because the person wants a new one
 * or because they think somebody else has the old one, and in the second case
 * leaving the other sessions alive answers the wrong question.
 *
 * Two callers on two connections, and the difference is not incidental.
 * `changeOwnPassword` runs as mr_app with the acting user set, so
 * `app.set_password` can insist the id belongs to whoever is asking. The
 * recovery path has no session to read a user from - that is the whole point of
 * it - so it runs on the owner connection, like the unsubscribe endpoint, and
 * what authorises it is the one-time code rather than a session.
 */
export async function setPassword(
  db: Database,
  input: {
    userId: string;
    passwordHash: string;
    recoveryCodeHash?: string | undefined;
    reason: 'password_changed' | 'recovery_used' | 'reset_code_used';
  },
): Promise<void> {
  await db.execute(sql`
    select app.set_password(
      ${input.userId}::uuid, ${input.passwordHash},
      ${input.recoveryCodeHash ?? null}, ${input.reason}
    )
  `);
}

/** A signed-in person changing their own password. */
export async function changeOwnPassword(
  db: Database,
  orgId: string,
  input: { userId: string; passwordHash: string },
): Promise<void> {
  await withTenant(
    db,
    orgId,
    (tx) => setPassword(tx, { ...input, reason: 'password_changed' }),
    input.userId,
  );
}

/**
 * Take the recovery code out of the account, whatever happens next.
 *
 * The hash comes back for the application to verify and is cleared in the same
 * transaction, so the code is one-time even if the reset that follows fails.
 * Null covers "no such account" and "no code set", and the caller must treat
 * them identically.
 */
export async function recoveryCodeFor(
  db: Database,
  username: string,
): Promise<{ userId: string; recoveryCodeHash: string } | null> {
  const rows = await db.execute<{ user_id: string; recovery_code_hash: string }>(sql`
    select * from app.recovery_code_for(${username})
  `);
  const row = rows[0];
  return row ? { userId: row.user_id, recoveryCodeHash: row.recovery_code_hash } : null;
}

/**
 * Spend a code that has already been verified.
 *
 * Separate from the read on purpose, and the separation is the fix: until
 * 2026-09-26 one function did both, clearing the hash before anybody checked the
 * code, so a single wrong guess by a stranger permanently removed an account's
 * only way back in (`20260926130000`). Reading has no side effect now, and the
 * spend is a compare-and-set - `false` means somebody else spent it first.
 */
export async function spendRecoveryCode(
  db: Database,
  input: { userId: string; expectedHash: string },
): Promise<boolean> {
  const rows = await db.execute<{ spent: boolean }>(sql`
    select app.spend_recovery_code(${input.userId}::uuid, ${input.expectedHash}) as spent
  `);
  return rows[0]?.spent === true;
}

/**
 * Ask for a reset code by mail (`20261005100000`).
 *
 * `true` means a job was enqueued; `false` covers an unknown name, a member with
 * no notification address and a request inside the per-account limits. The
 * caller logs the difference and must never show it.
 */
export async function requestPasswordReset(db: Database, username: string): Promise<boolean> {
  const rows = await db.execute<{ queued: boolean }>(sql`
    select app.request_password_reset(${username}) as queued
  `);
  return rows[0]?.queued === true;
}

/**
 * The worker's half: store the hash of the code it generated, and learn where to
 * mail it. Null means send nothing - the request went stale or the address went.
 */
export async function issuePasswordResetCode(
  db: Database,
  input: { userId: string; codeHash: string },
): Promise<string | null> {
  const rows = await db.execute<{ address: string | null }>(sql`
    select app.issue_password_reset_code(${input.userId}::uuid, ${input.codeHash}) as address
  `);
  return rows[0]?.address ?? null;
}

/** A live emailed code for this name, or null. Reads only, like `recoveryCodeFor`. */
export async function passwordResetCodeFor(
  db: Database,
  username: string,
): Promise<{ userId: string; codeHash: string } | null> {
  const rows = await db.execute<{ user_id: string; code_hash: string }>(sql`
    select * from app.password_reset_code_for(${username})
  `);
  const row = rows[0];
  return row ? { userId: row.user_id, codeHash: row.code_hash } : null;
}

/** A wrong guess against the code that was read; the fifth ends the code. */
export async function recordPasswordResetCodeFailure(
  db: Database,
  input: { userId: string; expectedHash: string },
): Promise<void> {
  await db.execute(sql`
    select app.password_reset_code_failed(${input.userId}::uuid, ${input.expectedHash})
  `);
}

/** Spend a verified emailed code. `false`: spent, expired or ended meanwhile. */
export async function spendPasswordResetCode(
  db: Database,
  input: { userId: string; expectedHash: string },
): Promise<boolean> {
  const rows = await db.execute<{ spent: boolean }>(sql`
    select app.spend_password_reset_code(${input.userId}::uuid, ${input.expectedHash}) as spent
  `);
  return rows[0]?.spent === true;
}

/**
 * An owner resetting a colleague's password.
 *
 * The one path where somebody sets another person's credential. The role check
 * and the "they are in this firm" check are both inside
 * `app.reset_member_password`, where the acting user comes from the session
 * rather than from a parameter.
 */
export async function resetMemberPassword(
  db: Database,
  orgId: string,
  input: {
    actorUserId: string;
    memberUserId: string;
    passwordHash: string;
    recoveryCodeHash: string;
  },
): Promise<boolean> {
  return withTenant(
    db,
    orgId,
    async (tx) => {
      const rows = await tx.execute<{ ok: boolean }>(sql`
        select app.reset_member_password(
          ${input.memberUserId}::uuid, ${input.passwordHash}, ${input.recoveryCodeHash}
        ) as ok
      `);
      return rows[0]?.ok === true;
    },
    input.actorUserId,
  );
}
