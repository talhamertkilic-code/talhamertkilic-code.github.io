import { sql } from 'drizzle-orm';
import { trialMailboxKey, uniqueSlug, type MembershipRole } from '@mr/core';
import type { Database } from './client.js';

/**
 * The front door: a firm coming into existence.
 *
 * Until this, organizations, users and memberships were created only by a demo
 * script. A person could authenticate perfectly well and then be refused by
 * every endpoint forever, because `app.resolve_membership` had nothing to
 * resolve - and the crawler ran headless, storing documents and summaries that
 * no firm was ever shown, because drafts are created per organization and there
 * were none.
 *
 * Owner-managed, because there is nobody else yet: the person who signs up is
 * the firm's owner by construction, and every other member arrives later by
 * invitation from them.
 */

export interface SignUpInput {
  /** The `sub` claim: the identity provider's id for this person. */
  authSubject: string;
  email: string;
  fullName: string | null;
  /** The firm's name as typed. The handle is derived from it. */
  organizationName: string;
}

export interface Membership {
  userId: string;
  orgId: string;
  orgName: string;
  orgSlug: string;
  role: MembershipRole;
  planKey: string;
  /**
   * Whether this signup got the trial.
   *
   * False when the mailbox has claimed one before - including for an account
   * that has since been deleted. The firm is still created; it just starts
   * needing a subscription, and the caller has to be able to say so.
   */
  trialGranted: boolean;
  /** Null when no trial was granted. */
  trialEndsAt: Date | null;
}

/** Five days, stated once. */
export const TRIAL_DAYS = 5;

/**
 * Everything a firm needs to exist, in one transaction.
 *
 * All of it or none of it: an organization with no membership is unreachable by
 * anybody, and a membership with no subscription resolves to no plan, which
 * `app.org_has_entitlement` reads as no entitlements - a firm that signed up and
 * silently cannot use the product.
 *
 * Runs on the owner connection. RLS is scoped by `app.current_org_id()`, and the
 * org whose rows these are does not exist yet when the first of them is written;
 * there is no tenant context to set. Nothing here takes an org id from the
 * caller, so there is no tenant to confuse: the org is the one being created.
 */
export async function signUp(db: Database, input: SignUpInput): Promise<Membership> {
  return db.transaction(async (tx) => {
    // The local projection of the identity. Upserted on the auth subject rather
    // than the email: a person may change the address on their account, and the
    // subject is the thing the provider promises is stable.
    const users = await tx.execute<{ id: string }>(sql`
      insert into users (auth_subject, email, full_name)
      values (${input.authSubject}, ${input.email}, ${input.fullName})
      on conflict (auth_subject) do update
        set email = excluded.email,
            full_name = coalesce(excluded.full_name, users.full_name),
            updated_at = now()
      returning id
    `);
    const userId = users[0]?.id;
    if (userId === undefined) throw new Error('user row was not written');

    // Signing up twice is a double-submitted form, not a second firm. Returning
    // what they already have is the only answer that does not leave somebody
    // owning two organizations they did not mean to create.
    const existing = await tx.execute<{
      org_id: string;
      name: string;
      slug: string;
      role: MembershipRole;
      plan_key: string | null;
    }>(sql`
      select m.org_id, o.name, o.slug, m.role, p.key as plan_key
      from memberships m
      join organizations o on o.id = m.org_id
      left join subscriptions s on s.org_id = m.org_id
      left join plans p on p.id = s.plan_id
      where m.user_id = ${userId}::uuid
      order by m.created_at
      limit 1
    `);
    const already = existing[0];
    if (already) {
      // A double-submitted form, not a second firm. Whatever trial they have is
      // the one they already had; claiming again here would consume a mailbox's
      // one shot on a form they pressed twice.
      const trialRows = await tx.execute<{ ends_at: Date | null }>(sql`
        select current_period_end as ends_at from subscriptions
         where org_id = ${already.org_id}::uuid and status = 'trialing'
      `);
      const endsAt = trialRows[0]?.ends_at ?? null;
      return {
        trialGranted: endsAt !== null && endsAt > new Date(),
        trialEndsAt: endsAt,
        userId,
        orgId: already.org_id,
        orgName: already.name,
        orgSlug: already.slug,
        role: already.role,
        planKey: already.plan_key ?? 'solo',
      };
    }

    // The slug is also the sending subdomain, so it has to be a free DNS label.
    // Read inside the transaction: two firms signing up at once with the same
    // name would otherwise both see the name as free, and the second insert
    // would fail on the unique index rather than taking the next suffix.
    const takenRows = await tx.execute<{ slug: string }>(sql`select slug from organizations`);
    const slug = uniqueSlug(
      input.organizationName,
      new Set(takenRows.map((r) => r.slug)),
    );

    const orgs = await tx.execute<{ id: string }>(sql`
      insert into organizations (name, slug) values (${input.organizationName}, ${slug})
      returning id
    `);
    const orgId = orgs[0]?.id;
    if (orgId === undefined) throw new Error('organization row was not written');

    // Owner: the person who created the firm. There is nobody else to be it, and
    // somebody has to be able to connect a mailbox and accept the DPA.
    await tx.execute(sql`
      insert into memberships (org_id, user_id, role)
      values (${orgId}::uuid, ${userId}::uuid, 'owner')
    `);

    // The trial, claimed against the mailbox rather than against the address.
    //
    // One per mailbox, permanently - a deleted account does not return it, which
    // is the only version of the rule that means anything. The claim is made on
    // the normalised form, because `a.h.m.e.t+deneme@gmail.com` and
    // `ahmet@gmail.com` are one inbox and a guard that cannot see that stops
    // nobody.
    //
    // An address we cannot normalise gets no trial rather than a free one: the
    // only way to reach this is a provider that verified something that is not
    // an address, and the safe direction is the closed one.
    const mailboxKey = trialMailboxKey(input.email);
    const trialGranted =
      mailboxKey === null
        ? false
        : (
            await tx.execute<{ ok: boolean }>(sql`
              select app.claim_trial(${mailboxKey}, ${orgId}::uuid) as ok
            `)
          )[0]?.ok === true;

    // Solo either way. Not Büro: client delivery makes the firm a data
    // controller over other people's personal data, and that is a decision they
    // have to make deliberately rather than one we make for them at signup.
    //
    // Without a subscription row `app.org_has_entitlement` finds no plan and
    // grants nothing, so the firm would see an empty product and no reason why.
    // `expired` is that same nothing, but with a reason the screen can state.
    const subscriptionRows = await tx.execute<{ ends_at: Date | null }>(sql`
      insert into subscriptions (org_id, plan_id, status, current_period_start, current_period_end)
      select
        ${orgId}::uuid,
        p.id,
        ${trialGranted ? 'trialing' : 'expired'}::subscription_status,
        now(),
        ${trialGranted ? sql`now() + make_interval(days => ${TRIAL_DAYS})` : sql`now()`}
      from plans p where p.key = 'solo'
      returning current_period_end as ends_at
    `);

    // Every source that works, on by default. A firm that has to discover a
    // catalogue before the product does anything is a firm that sees nothing on
    // its first morning; the per-source switches are there to turn a noisy one
    // off, not to have to turn the product on.
    await tx.execute(sql`
      insert into org_sources (org_id, source_id)
      select ${orgId}::uuid, s.id from sources s where s.status = 'active'
      on conflict (org_id, source_id) do nothing
    `);

    return {
      userId,
      orgId,
      orgName: input.organizationName,
      orgSlug: slug,
      role: 'owner',
      planKey: 'solo',
      trialGranted,
      trialEndsAt: trialGranted ? (subscriptionRows[0]?.ends_at ?? null) : null,
    };
  });
}

export interface CurrentContext {
  userId: string;
  email: string;
  fullName: string | null;
  orgId: string;
  orgName: string;
  orgSlug: string;
  role: MembershipRole;
  planKey: string;
  planNameTr: string;
  pricingMode: string;
  subscriptionStatus: string;
  /** Whether the firm may keep a client list and send to it. */
  clientDeliveryEnabled: boolean;
  /** Null until the firm accepts the data-processing agreement. */
  dpaAcceptedAt: Date | null;
  /** How many sources are switched on, and how many exist to switch on. */
  activeSourceCount: number;
  availableSourceCount: number;
  /** Seats the plan allows. Null means negotiated - Partner. */
  seatLimit: number | null;
  /** Members plus outstanding invitations. */
  seatsUsed: number;
}

/**
 * Who the caller is and what their firm may do - the first request a panel makes.
 *
 * The entitlement is read from `app.org_has_entitlement` rather than inferred
 * from the plan key here. The SQL function is the single authority (CLAUDE.md),
 * and a second implementation that agrees today is a second implementation that
 * disagrees after the next plan change.
 */
export async function currentContext(
  db: Database,
  authSubject: string,
): Promise<CurrentContext | null> {
  const rows = await db.execute<{
    user_id: string;
    email: string;
    full_name: string | null;
    org_id: string;
    org_name: string;
    org_slug: string;
    role: MembershipRole;
    plan_key: string | null;
    plan_name_tr: string | null;
    pricing_mode: string | null;
    subscription_status: string | null;
    client_delivery: boolean;
    dpa_accepted_at: Date | null;
    active_sources: number;
    available_sources: number;
    seat_limit: number | null;
    seats_used: number;
  }>(sql`
    select
      u.id as user_id, u.email, u.full_name,
      o.id as org_id, o.name as org_name, o.slug as org_slug,
      m.role,
      p.key as plan_key, p.name_tr as plan_name_tr, p.pricing_mode::text as pricing_mode,
      s.status::text as subscription_status,
      app.org_has_entitlement(o.id, 'client_delivery.enabled') as client_delivery,
      o.dpa_accepted_at,
      (
        select count(*)::int from org_sources os
        join sources src on src.id = os.source_id
        where os.org_id = o.id and os.is_enabled and src.status = 'active'
      ) as active_sources,
      (select count(*)::int from sources where status = 'active') as available_sources,
      -- From app.seat_limit rather than from the plan key, because it does one
      -- thing the key alone cannot: a firm with no live subscription falls back
      -- to the Solo ceiling rather than to unlimited.
      app.seat_limit(o.id) as seat_limit,
      app.seats_in_use(o.id) as seats_used
    from users u
    join memberships m on m.user_id = u.id
    join organizations o on o.id = m.org_id
    left join subscriptions s on s.org_id = o.id
    left join plans p on p.id = s.plan_id
    where u.auth_subject = ${authSubject}
    order by m.created_at
    limit 1
  `);

  const row = rows[0];
  if (!row) return null;

  return {
    userId: row.user_id,
    email: row.email,
    fullName: row.full_name,
    orgId: row.org_id,
    orgName: row.org_name,
    orgSlug: row.org_slug,
    role: row.role,
    planKey: row.plan_key ?? 'solo',
    planNameTr: row.plan_name_tr ?? 'Solo',
    pricingMode: row.pricing_mode ?? 'unpriced',
    subscriptionStatus: row.subscription_status ?? 'expired',
    clientDeliveryEnabled: row.client_delivery,
    dpaAcceptedAt: row.dpa_accepted_at,
    activeSourceCount: Number(row.active_sources),
    availableSourceCount: Number(row.available_sources),
    seatLimit: row.seat_limit ?? null,
    seatsUsed: Number(row.seats_used),
  };
}

/**
 * Which firms want documents from this source.
 *
 * The pipeline's fan-out at the organization level. Until now it took a single
 * `persistForOrgId` - a placeholder from when exactly one firm was imagined -
 * so with two firms the second would have received nothing, silently.
 *
 * A paused source returns nobody even if a firm has it switched on, so
 * un-pausing is the only thing that starts delivery and the catalogue stays the
 * single place that decides what runs.
 */
export interface SubscribedOrg {
  orgId: string;
  /** Which summary style this firm reads this source in; null means the default. */
  preferredStyle: string | null;
  /** Only these topics; empty means everything the source carries. */
  topicFilter: string[];
}

export async function orgsSubscribedTo(
  db: Database,
  sourceId: string,
): Promise<SubscribedOrg[]> {
  const rows = await db.execute<{
    org_id: string;
    preferred_style: string | null;
    topic_filter: string[];
  }>(sql`
    select os.org_id, os.preferred_style, os.topic_filter
    from org_sources os
    join sources src on src.id = os.source_id
    where os.source_id = ${sourceId}::uuid
      and os.is_enabled
      and src.status = 'active'
  `);

  return rows.map((r) => ({
    orgId: r.org_id,
    preferredStyle: r.preferred_style,
    topicFilter: r.topic_filter ?? [],
  }));
}
