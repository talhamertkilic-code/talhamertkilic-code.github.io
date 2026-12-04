import { sql } from 'drizzle-orm';
import type { MembershipRole } from '@mr/core';
import type { Database } from './client.js';
import { withTenant } from './client.js';

/**
 * Storage for the OAuth handshake and its result.
 *
 * Everything here goes through a SECURITY DEFINER function rather than a query
 * this module shapes, because the state hash and the PKCE verifier must never be
 * reachable by a select the application could be talked into building. The
 * functions are the only door.
 */

export interface ResolvedMembership {
  userId: string;
  orgId: string;
  role: MembershipRole;
  email: string;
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
  authSubject: string,
): Promise<ResolvedMembership | null> {
  const rows = await db.execute<{
    user_id: string;
    org_id: string;
    role: MembershipRole;
    email: string;
    plan_key: string;
    subscription_status: string;
    period_end: string | null;
    subscription_live: boolean;
  }>(sql`select * from app.resolve_membership(${authSubject})`);

  const row = rows[0];
  return row
    ? {
        userId: row.user_id,
        orgId: row.org_id,
        role: row.role,
        email: row.email,
        planKey: row.plan_key,
        subscriptionStatus: row.subscription_status,
        periodEnd: row.period_end ? new Date(row.period_end) : null,
        subscriptionLive: row.subscription_live,
      }
    : null;
}

/**
 * Record a handshake in progress.
 *
 * The owner check is repeated inside `app.begin_oauth_flow`; passing it here as
 * well is not redundancy for its own sake - it means the API's answer and the
 * database's answer have to agree, and a disagreement surfaces as an error
 * rather than as a mailbox connected by somebody who should not have.
 */
export async function beginOAuthFlow(
  db: Database,
  input: {
    stateHash: string;
    orgId: string;
    userId: string;
    provider: 'gmail' | 'microsoft';
    pkceVerifier: string;
  },
): Promise<string> {
  const rows = await db.execute<{ id: string }>(sql`
    select app.begin_oauth_flow(
      ${input.stateHash}, ${input.orgId}::uuid, ${input.userId}::uuid,
      ${input.provider}::email_provider, ${input.pkceVerifier}
    ) as id
  `);
  const id = rows[0]?.id;
  if (!id) throw new Error('begin_oauth_flow returned no id');
  return id;
}

export interface ConsumedState {
  orgId: string;
  userId: string;
  provider: 'gmail' | 'microsoft';
  pkceVerifier: string;
}

/**
 * Redeem a state exactly once.
 *
 * Null covers unknown, expired and already-used, and the caller must treat all
 * three identically: an endpoint that distinguishes them tells whoever is
 * probing it which of their guesses was closest.
 */
export async function consumeOAuthState(
  db: Database,
  stateHash: string,
): Promise<ConsumedState | null> {
  const rows = await db.execute<{
    org_id: string;
    user_id: string;
    provider: 'gmail' | 'microsoft';
    pkce_verifier: string;
  }>(sql`select * from app.consume_oauth_state(${stateHash})`);

  const row = rows[0];
  return row
    ? {
        orgId: row.org_id,
        userId: row.user_id,
        provider: row.provider,
        pkceVerifier: row.pkce_verifier,
      }
    : null;
}

export interface ConnectMailboxInput {
  userId: string;
  provider: 'gmail' | 'microsoft';
  emailAddress: string;
  /** Already sealed against this firm's id. The plaintext never reaches here. */
  refreshTokenCiphertext: string;
  tokenKeyVersion: number;
  scopesGranted: readonly string[];
}

/**
 * Store the grant, replacing whatever was connected before.
 *
 * The old account is revoked rather than deleted: `deliveries` point at it, and
 * those rows are the firm's ETK evidence that a message was sent. Deleting the
 * account would either take the evidence with it or leave it dangling.
 *
 * Both writes in one transaction, because the partial unique index allows only
 * one live account per firm - a gap between them would be a window in which the
 * insert fails and the firm has no sending account at all.
 */
export async function connectMailbox(
  db: Database,
  orgId: string,
  input: ConnectMailboxInput,
): Promise<{ emailAccountId: string; replaced: boolean }> {
  return withTenant(db, orgId, async (tx) => {
    const previous = await tx.execute<{ id: string }>(sql`
      update email_accounts
         set revoked_at = now(), last_error = 'Yeni bir posta kutusu bağlandı.'
       where org_id = ${orgId}::uuid and revoked_at is null
      returning id
    `);

    const inserted = await tx.execute<{ id: string }>(sql`
      insert into email_accounts
        (org_id, provider, email_address, refresh_token_ciphertext, token_key_version,
         scopes_granted, connected_by_user_id)
      values (
        ${orgId}::uuid, ${input.provider}::email_provider, ${input.emailAddress},
        ${input.refreshTokenCiphertext}, ${input.tokenKeyVersion},
        ${sql.param(input.scopesGranted as string[])}::text[], ${input.userId}::uuid
      )
      returning id
    `);

    const id = inserted[0]?.id;
    if (!id) throw new Error('email account insert returned no id');

    await tx.execute(sql`
      insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
      values (
        ${orgId}::uuid, ${input.userId}::uuid, 'oauth.connected', 'email_accounts',
        ${id}::uuid,
        ${JSON.stringify({
          provider: input.provider,
          scopes: input.scopesGranted,
          replacedPrevious: previous.length > 0,
        })}::jsonb
      )
    `);

    return { emailAccountId: id, replaced: previous.length > 0 };
  }, input.userId);
}

/**
 * Keep the refresh token a provider rotated to.
 *
 * Microsoft may hand back a new refresh token on every refresh. Keeping the old
 * one works until it ages out, and then the mailbox stops sending ninety days
 * after it was connected, on no particular day anybody would think to check.
 * The new token arrives already sealed against the firm, and replaces the old
 * one only on the live account it was issued for.
 */
export async function storeRotatedRefreshToken(
  db: Database,
  orgId: string,
  input: { emailAccountId: string; refreshTokenCiphertext: string; tokenKeyVersion: number },
): Promise<boolean> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`
      update email_accounts
         set refresh_token_ciphertext = ${input.refreshTokenCiphertext},
             token_key_version = ${input.tokenKeyVersion},
             updated_at = now()
       where id = ${input.emailAccountId}::uuid
         and org_id = ${orgId}::uuid
         and revoked_at is null
      returning id
    `);
    return rows.length > 0;
  });
}

/**
 * Disconnect the firm's mailbox.
 *
 * Revoking here stops us sending; it does not withdraw the grant at Google. The
 * caller should do both, and the firm can always revoke at
 * myaccount.google.com - which is the copy of that switch we do not control and
 * should never pretend to.
 */
export async function revokeMailbox(
  db: Database,
  orgId: string,
  userId: string,
): Promise<{ revoked: boolean }> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`
      update email_accounts
         set revoked_at = now(), last_error = 'Büro tarafından bağlantı kesildi.'
       where org_id = ${orgId}::uuid and revoked_at is null
      returning id
    `);

    if (rows.length === 0) return { revoked: false };

    await tx.execute(sql`
      insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
      values (
        ${orgId}::uuid, ${userId}::uuid, 'oauth.revoked', 'email_accounts',
        ${rows[0]?.id}::uuid, '{}'::jsonb
      )
    `);

    return { revoked: true };
  }, userId);
}
