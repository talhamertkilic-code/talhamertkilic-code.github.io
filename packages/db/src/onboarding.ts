import { sql } from 'drizzle-orm';
import type { LegalDocument, MembershipRole, TrialPlanKey } from '@mr/core';
import type { Database } from './client.js';
import { withTenant } from './client.js';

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

/**
 * A name, a password and a package. Nothing else.
 *
 * No person's name and no firm's name (2026-09-13, migration 20260913140000),
 * and since 2026-09-25 no address either: identity is a username we hold and a
 * password we only ever see the hash of. Where to send a notification is asked
 * separately, in the panel, and may be left empty.
 */
export interface RegisterInput {
  username: string;
  /** scrypt, from `hashPassword`. The password itself never reaches this layer. */
  passwordHash: string;
  /**
   * The one-time recovery code, hashed. Optional only so a test can leave it
   * out; the API always sets one, because without an address on file it is the
   * only way back into a firm whose owner forgets their password.
   */
  recoveryCodeHash?: string | undefined;
  /**
   * Which package the trial runs on: `solo` or `buro`, from the card the firm
   * clicked. Partner is quoted rather than sold, so it is not trialable and
   * `app.register` refuses it.
   */
  planKey?: TrialPlanKey;
}

export interface Membership {
  userId: string;
  orgId: string;
  orgSlug: string;
  role: MembershipRole;
  planKey: string;
  /**
   * Whether this registration got the trial.
   *
   * False when the username has claimed one before - including for an account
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
 * Through `app.register`, a SECURITY DEFINER function, because this runs on the
 * API's connection and that connection is mr_app in production. The statements
 * used to be written here; measured on 2026-09-14, the first of them failed as
 * mr_app with "permission denied for table users" - signing up worked only in
 * development, where the app connection falls back to the owner.
 *
 * Not idempotent the way `app.sign_up` was, and it cannot be: that one was
 * keyed on a provider's subject claim, so a double-submitted form arrived with
 * the same identity and could return the existing firm. A registration form
 * submitted twice is a second attempt at the same username, and the honest
 * answer is that the name is taken.
 */
export async function register(db: Database, input: RegisterInput): Promise<Membership> {
  const rows = await db.execute<{
    user_id: string;
    org_id: string;
    org_slug: string;
    role: MembershipRole;
    plan_key: string;
    trial_granted: boolean;
    trial_ends_at: string | null;
  }>(sql`
    select * from app.register(
      ${input.username}, ${input.passwordHash},
      ${input.recoveryCodeHash ?? null}, ${input.planKey ?? 'solo'}
    )
  `);

  const row = rows[0];
  if (!row) throw new Error('register returned no firm');

  return {
    userId: row.user_id,
    orgId: row.org_id,
    orgSlug: row.org_slug,
    role: row.role,
    planKey: row.plan_key,
    trialGranted: row.trial_granted,
    trialEndsAt: row.trial_ends_at ? new Date(row.trial_ends_at) : null,
  };
}

export interface CurrentContext {
  userId: string;
  username: string;
  orgId: string;
  orgSlug: string;
  role: MembershipRole;
  planKey: string;
  planNameTr: string;
  pricingMode: string;
  subscriptionStatus: string;
  /**
   * The same authority `authenticate()` gates every route on
   * (`app.subscription_is_live`), read here so the panel can draw the right
   * screen before it hits a 402 rather than after - a status string alone
   * cannot say whether a `past_due` row is still in its grace period.
   */
  subscriptionLive: boolean;
  /** Null when there is no subscription row. */
  currentPeriodEnd: Date | null;
  /** Whether the firm may keep a client list and send to it. */
  clientDeliveryEnabled: boolean;
  /** Null until the firm accepts the data-processing agreement. */
  dpaAcceptedAt: Date | null;
  /** Texts this person still has to accept before the panel opens. */
  pendingLegal: LegalDocument[];
  /** How many sources are switched on, and how many exist to switch on. */
  activeSourceCount: number;
  availableSourceCount: number;
  /** Seats the plan allows. Null means negotiated - Partner. */
  seatLimit: number | null;
  /** Members plus outstanding invitations. */
  seatsUsed: number;
  /**
   * When the firm was given the last thirty days. Null for the first minute or
   * so after signing up, while the drafts are being made.
   */
  backfilledAt: Date | null;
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
  userId: string,
): Promise<CurrentContext | null> {
  // Through app.current_context: before the firm is known there is no tenant
  // context, and memberships and organizations are invisible to mr_app without
  // one - the query that used to be here returned nothing for a real member on
  // the production connection (found 2026-09-14, 20260914120000).
  const rows = await db.execute<{
    user_id: string;
    username: string;
    org_id: string;
    org_slug: string;
    role: MembershipRole;
    plan_key: string | null;
    plan_name_tr: string | null;
    pricing_mode: string | null;
    subscription_status: string | null;
    subscription_live: boolean;
    current_period_end: string | null;
    client_delivery: boolean;
    dpa_accepted_at: string | null;
    pending_legal: string[] | null;
    active_sources: number;
    available_sources: number;
    seat_limit: number | null;
    seats_used: number;
    backfilled_at: string | null;
  }>(sql`select * from app.current_context(${userId}::uuid)`);

  const row = rows[0];
  if (!row) return null;

  return {
    userId: row.user_id,
    username: row.username,
    orgId: row.org_id,
    orgSlug: row.org_slug,
    role: row.role,
    planKey: row.plan_key ?? 'solo',
    planNameTr: row.plan_name_tr ?? 'Solo',
    pricingMode: row.pricing_mode ?? 'unpriced',
    subscriptionStatus: row.subscription_status ?? 'expired',
    subscriptionLive: row.subscription_live,
    currentPeriodEnd: row.current_period_end ? new Date(row.current_period_end) : null,
    clientDeliveryEnabled: row.client_delivery,
    dpaAcceptedAt: row.dpa_accepted_at ? new Date(row.dpa_accepted_at) : null,
    pendingLegal: (row.pending_legal ?? []) as LegalDocument[],
    activeSourceCount: Number(row.active_sources),
    availableSourceCount: Number(row.available_sources),
    seatLimit: row.seat_limit ?? null,
    seatsUsed: Number(row.seats_used),
    backfilledAt: row.backfilled_at ? new Date(row.backfilled_at) : null,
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


/**
 * Move a running trial between Solo and Büro.
 *
 * The panel has always said the packages may be swapped during the trial, and
 * that is the honest offer: a firm that starts on Solo and wants to see what
 * the client bulletin actually looks like should be able to look.
 *
 * What it must not become is a way to keep restarting the clock, so the
 * database decides all of it - a running trial, one of the two trialable
 * packages, the owner, and the end date read rather than written. This function
 * only carries the answer.
 *
 * The actor is set as well as passed: from a request the function refuses an id
 * that is not the session's own (20261006100000), so without it the owner's
 * own change would be refused on mr_app.
 */
export async function chooseTrialPlan(
  db: Database,
  orgId: string,
  input: { userId: string; planKey: TrialPlanKey },
): Promise<{ planKey: string; trialEndsAt: Date | null }> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{ plan_key: string; trial_ends_at: string | null }>(sql`
      select * from app.choose_trial_plan(${input.userId}::uuid, ${input.planKey})
    `);
    const row = rows[0];
    if (!row) throw new Error('choose_trial_plan returned nothing');
    return {
      planKey: row.plan_key,
      trialEndsAt: row.trial_ends_at ? new Date(row.trial_ends_at) : null,
    };
  }, input.userId);
}

/** What closing did: the firm went, or one person left it. */
export interface AccountClosure {
  outcome: 'closed' | 'left';
  erasedRecipients: number;
}

/**
 * Close the account.
 *
 * Everything the decision needs is in `app.close_account`: who may do it, what
 * is erased, what has to survive as evidence and why. This carries the answer
 * back, because the difference between "the firm is gone" and "you left it" is
 * a different sentence on the screen.
 */
export async function closeAccount(
  db: Database,
  orgId: string,
  userId: string,
): Promise<AccountClosure> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{ outcome: string; erased_recipients: number }>(sql`
      select * from app.close_account(${userId}::uuid)
    `);
    const row = rows[0];
    if (!row) throw new Error('close_account returned nothing');
    return {
      outcome: row.outcome === 'closed' ? 'closed' : 'left',
      erasedRecipients: Number(row.erased_recipients ?? 0),
    };
  }, userId);
}
