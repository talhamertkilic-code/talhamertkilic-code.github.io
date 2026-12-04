import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { MembershipRole } from '@mr/core';
import { withTenant, type Database } from './client.js';

/**
 * Getting a second person into a firm.
 *
 * We do not send the invitation. Our own outbound mail is off deliberately - the
 * relay would have put personal data outside Turkey - so this issues a link and
 * the owner passes it on themselves. That works for a firm with no mailbox
 * connected at all, and a colleague's address never leaves our systems.
 *
 * Which makes the link a credential, and it is treated as one: 256 bits of
 * randomness, stored as a hash, single use, expiring, and bound to the address
 * it was issued for. A link gets forwarded and pasted into group chats; binding
 * it to the address means a leaked one is useless to anybody else.
 */

/** Roles an existing firm can hand out. Owner is set at signup and never invited. */
export type InvitableRole = Extract<MembershipRole, 'lawyer' | 'assistant'>;

export interface IssuedInvitation {
  id: string;
  email: string;
  role: InvitableRole;
  expiresAt: Date;
  /**
   * The only time this value exists anywhere. It is not stored, cannot be read
   * back, and a lost link is re-issued rather than recovered.
   */
  token: string;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * The driver returns `timestamptz` as a string through this path, not a Date.
 *
 * Every other module in the package converts explicitly; these did not, and the
 * expiry comparison called `.getTime()` on a string. It typechecked, because the
 * row type said Date and nothing verifies that claim - which is the whole failure
 * mode: a type annotation on a raw query is an assertion, not a check.
 */
function asDate(value: string | Date): Date {
  return value instanceof Date ? value : new Date(value);
}

/**
 * Normalising an address for comparison, not for storage.
 *
 * Stored as typed, because that is what the owner will recognise in the list;
 * compared in lower case, because mail addresses are case-insensitive in
 * practice and "Ayse@" for a colleague who signs in as "ayse@" is a typo rather
 * than a different person.
 */
function normaliseEmail(email: string): string {
  return email.trim();
}

export async function inviteMember(
  db: Database,
  orgId: string,
  invitedByUserId: string,
  input: { email: string; role: InvitableRole },
): Promise<IssuedInvitation> {
  const email = normaliseEmail(input.email);

  // 32 bytes, base64url: long enough that guessing is not a strategy, short
  // enough to survive being pasted into a messenger without being wrapped.
  const token = randomBytes(32).toString('base64url');

  return withTenant(db, orgId, async (tx) => {
    // There used to be a check here for "this address already belongs to a
    // member", and it cannot exist any more: members have no address on file
    // (2026-09-25). The invitation is addressed to a colleague so a link can be
    // sent; what happens on the other end is a registration, and the seat limit
    // is what refuses a firm that has run out of room.
    //
    // An owner who invites somebody already in the firm now gets a link that
    // cannot be redeemed twice rather than a refusal, which is a worse message
    // and the honest cost of not holding addresses.

    // Re-inviting is a new link, not a second pending row. Two outstanding
    // invitations for one person means revoking one and believing the person is
    // locked out - so the old one dies here, which also makes a link the owner
    // has lost track of stop working the moment they issue another.
    await tx.execute(sql`
      update invitations
         set revoked_at = now(), revoked_by_user_id = ${invitedByUserId}::uuid, updated_at = now()
      where org_id = ${orgId}::uuid
        and lower(email) = lower(${email})
        and accepted_at is null and revoked_at is null
    `);

    const rows = await tx.execute<{ id: string; expires_at: string | Date }>(sql`
      insert into invitations (org_id, email, role, invited_by_user_id, token_hash)
      values (
        ${orgId}::uuid, ${email}, ${input.role}::membership_role,
        ${invitedByUserId}::uuid, ${hashToken(token)}
      )
      returning id, expires_at
    `);

    const row = rows[0];
    if (!row) throw new Error('invitation row was not written');

    return { id: row.id, email, role: input.role, expiresAt: asDate(row.expires_at), token };
  }, invitedByUserId);
}

export interface PendingInvitation {
  id: string;
  /** Where the link was sent. The invitee's address, not an identity we keep. */
  email: string;
  role: InvitableRole;
  /** The login name of whoever issued it. */
  invitedByUsername: string | null;
  createdAt: Date;
  expiresAt: Date;
  /** Expired but not yet swept: shown as expired rather than hidden. */
  expired: boolean;
}

export interface FirmMember {
  userId: string;
  /** The name they sign in with. There is no address on file for a member. */
  username: string;
  role: MembershipRole;
  joinedAt: Date;
}

/**
 * Who is in the firm and who has been asked.
 *
 * Expired invitations are listed rather than filtered out. An owner who invited
 * somebody last month and sees nothing will conclude the invitation was never
 * sent; seeing it expired tells them what to do instead.
 */
export interface SeatState {
  /** How many people the plan allows. Null means negotiated - Partner. */
  limit: number | null;
  /** Members plus outstanding invitations. */
  used: number;
}

/**
 * Seats, read from the database rather than derived here.
 *
 * `app.seat_limit` is the authority and it does one thing the plan key alone
 * cannot: a firm with no live subscription falls back to the Solo ceiling rather
 * than to unlimited. Recomputing that in TypeScript is how the two answers come
 * to disagree.
 */
export async function seatState(db: Database, orgId: string): Promise<SeatState> {
  const rows = await db.execute<{ seat_limit: number | null; used: number }>(sql`
    select app.seat_limit(${orgId}::uuid) as seat_limit,
           app.seats_in_use(${orgId}::uuid) as used
  `);
  const row = rows[0];
  return { limit: row?.seat_limit ?? null, used: Number(row?.used ?? 0) };
}

export async function listMembers(
  db: Database,
  orgId: string,
): Promise<{ members: FirmMember[]; invitations: PendingInvitation[]; seats: SeatState }> {
  return withTenant(db, orgId, async (tx) => {
    const memberRows = await tx.execute<{
      user_id: string;
      username: string;
      role: MembershipRole;
      created_at: string | Date;
    }>(sql`
      select m.user_id, u.username, m.role, m.created_at
      from memberships m
      join users u on u.id = m.user_id
      where m.org_id = ${orgId}::uuid
      order by m.created_at
    `);

    const inviteRows = await tx.execute<{
      id: string;
      email: string;
      role: InvitableRole;
      invited_by_username: string | null;
      created_at: string | Date;
      expires_at: string | Date;
    }>(sql`
      select i.id, i.email, i.role, u.username as invited_by_username, i.created_at, i.expires_at
      from invitations i
      left join users u on u.id = i.invited_by_user_id
      where i.org_id = ${orgId}::uuid
        and i.accepted_at is null and i.revoked_at is null
      order by i.created_at desc
    `);

    const seatRows = await tx.execute<{ seat_limit: number | null; used: number }>(sql`
      select app.seat_limit(${orgId}::uuid) as seat_limit,
             app.seats_in_use(${orgId}::uuid) as used
    `);

    const now = Date.now();
    return {
      seats: {
        limit: seatRows[0]?.seat_limit ?? null,
        used: Number(seatRows[0]?.used ?? 0),
      },
      members: memberRows.map((r) => ({
        userId: r.user_id,
        username: r.username,
        role: r.role,
        joinedAt: asDate(r.created_at),
      })),
      invitations: inviteRows.map((r) => ({
        id: r.id,
        email: r.email,
        role: r.role,
        invitedByUsername: r.invited_by_username,
        createdAt: asDate(r.created_at),
        expiresAt: asDate(r.expires_at),
        expired: asDate(r.expires_at).getTime() <= now,
      })),
    };
  });
}

/** Withdraw an invitation that has not been used. */
export async function revokeInvitation(
  db: Database,
  orgId: string,
  invitationId: string,
  actorUserId: string,
): Promise<boolean> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`
      update invitations
         set revoked_at = now(), revoked_by_user_id = ${actorUserId}::uuid, updated_at = now()
      where id = ${invitationId}::uuid
        and org_id = ${orgId}::uuid
        and accepted_at is null and revoked_at is null
      returning id
    `);
    return rows.length > 0;
  }, actorUserId);
}

export interface AcceptedMembership {
  orgId: string;
  userId: string;
  role: MembershipRole;
}

/**
 * Join a firm with a link.
 *
 * On the owner connection, and this is the one place in the product where that
 * is right: the person accepting has no membership yet, so there is no tenant
 * context to set and the row is invisible to any policy-scoped query. Every
 * check - revoked, accepted, expired - is made inside `app.accept_invitation`,
 * so no second code path can join somebody to a firm by forgetting one.
 *
 * The invitee registers first and redeems the token as themselves. It used to be
 * bound to the address they signed in with, which made a leaked link worthless
 * without that mailbox; there is no address on file since 2026-09-25, so what
 * binds it now is that the token is single-use, expires in seven days, and can
 * be withdrawn from the panel the moment the owner suspects it went astray.
 */
export async function acceptInvitation(
  db: Database,
  input: { token: string; userId: string },
): Promise<AcceptedMembership> {
  const rows = await db.execute<{ org_id: string; user_id: string; role: MembershipRole }>(sql`
    select * from app.accept_invitation(${hashToken(input.token)}, ${input.userId}::uuid)
  `);

  const row = rows[0];
  if (!row) throw new Error('invitation accepted but no membership returned');
  return { orgId: row.org_id, userId: row.user_id, role: row.role };
}

export interface InvitedRegistration extends AcceptedMembership {
  orgSlug: string;
  /** The inviting firm's package; the newcomer brings no trial of their own. */
  planKey: string;
}

/**
 * Register straight into the firm that sent the link.
 *
 * Not `register` followed by `acceptInvitation`: that founded a firm of the
 * newcomer's own first, and with one firm per person (20261006110000) they
 * would have signed in to it and never to the one that invited them. Here the
 * person and the membership are one statement, and an invitation that does not
 * work leaves no account behind.
 */
export async function registerByInvitation(
  db: Database,
  input: { username: string; passwordHash: string; recoveryCodeHash?: string | undefined; token: string },
): Promise<InvitedRegistration> {
  const rows = await db.execute<{
    user_id: string;
    org_id: string;
    org_slug: string;
    role: MembershipRole;
    plan_key: string;
  }>(sql`
    select * from app.register_by_invitation(
      ${input.username}, ${input.passwordHash}, ${input.recoveryCodeHash ?? null}, ${hashToken(input.token)}
    )
  `);

  const row = rows[0];
  if (!row) throw new Error('register_by_invitation returned no membership');
  return {
    userId: row.user_id,
    orgId: row.org_id,
    orgSlug: row.org_slug,
    role: row.role,
    planKey: row.plan_key,
  };
}

/**
 * Take somebody out of the firm.
 *
 * Their user row stays: they may be a member of another firm, and their id is
 * on drafts they approved. Only the membership goes, and with it their access.
 *
 * The last owner is protected by a database trigger rather than by a check here.
 * "Count the owners, then delete" is a race between two owners resigning at
 * once, and a firm with no owner is one nobody can administer - no mailbox, no
 * domain, no DPA, nobody else invited - while every row still sits there.
 *
 * `actorUserId` is whoever asked, and the database checks that they are an
 * owner (20260919130000). `userId` is who is being removed; the two are
 * separate arguments because confusing them is exactly how an assistant would
 * end up authorising their own promotion.
 */
export async function removeMember(
  db: Database,
  orgId: string,
  userId: string,
  actorUserId: string,
): Promise<boolean> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{ user_id: string }>(sql`
      delete from memberships
      where org_id = ${orgId}::uuid and user_id = ${userId}::uuid
      returning user_id
    `);
    return rows.length > 0;
  }, actorUserId);
}

/**
 * Change what somebody may do. The last owner cannot demote themselves, and
 * nobody but an owner can change anybody - the database checks `actorUserId`.
 */
export async function changeMemberRole(
  db: Database,
  orgId: string,
  userId: string,
  role: MembershipRole,
  actorUserId: string,
): Promise<boolean> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{ user_id: string }>(sql`
      update memberships set role = ${role}::membership_role, updated_at = now()
      where org_id = ${orgId}::uuid and user_id = ${userId}::uuid
      returning user_id
    `);
    return rows.length > 0;
  }, actorUserId);
}
