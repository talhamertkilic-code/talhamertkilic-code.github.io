import { AppError } from '../errors.js';

/**
 * The authentication boundary.
 *
 * Auth sits behind our own interface because the whole data layer has to be able
 * to move to Turkey (CLAUDE.md, portability). Supabase issues the tokens today;
 * the rest of the codebase only ever sees this interface, so replacing it is one
 * file rather than an audit of every call site.
 */

export type MembershipRole = 'owner' | 'lawyer' | 'assistant';

/**
 * A verified caller.
 *
 * `orgId` is resolved from the database, never taken from the token. A tenant id
 * carried in a claim is a tenant id the client can ask for, and the whole
 * isolation model rests on this value being one we looked up rather than one we
 * were handed.
 */
export interface AuthenticatedUser {
  userId: string;
  /** The name they signed in with. There is no address on file; see auth/password.ts. */
  username: string;
  orgId: string;
  role: MembershipRole;
  /** What the firm is on, and whether it may still use it. */
  subscription: SubscriptionState;
  /**
   * Legal texts this person has not accepted the current version of.
   *
   * Carried alongside the caller for the same reason `subscription.live` is: a
   * gate each route has to close by hand is a gate that will be open on the
   * route somebody adds next month. `app.resolve_membership` answers it in the
   * same round trip as the membership, and `authenticate` refuses on it once.
   */
  pendingLegal: readonly LegalDocument[];
}

/**
 * The texts a person or a firm accepts, as the database enum names them.
 *
 * The first two are personal acknowledgements and the panel asks for them
 * immediately after signing in; the DPA is the firm's and is asked for at the
 * moment it first matters, which is the first client.
 */
export const LEGAL_DOCUMENTS = [
  'kvkk_aydinlatma',
  'kullanim_kosullari',
  'veri_isleme_sozlesmesi',
] as const;

export type LegalDocument = (typeof LEGAL_DOCUMENTS)[number];

/** The two that stand between signing in and using the panel. */
export const PANEL_LEGAL_DOCUMENTS: readonly LegalDocument[] = [
  'kvkk_aydinlatma',
  'kullanim_kosullari',
];

/**
 * The firm's standing with us, as one answer.
 *
 * `live` is `app.subscription_is_live` - the database decides, and this is a
 * copy carried alongside the caller so a route can refuse without a second
 * round trip. Like every other TypeScript copy of a permission in this
 * codebase, it is for deciding what to answer, never the last word: the tables
 * themselves are behind policies that ask the database again.
 */
export interface SubscriptionState {
  planKey: string;
  status: string;
  endsAt: Date | null;
  live: boolean;
}

/** The claims we are prepared to believe from a token, before any lookup. */
export interface VerifiedToken {
  /** The `sub` claim, which is `users.id`: we issue these, so it names the row. */
  subject: string;
  username: string;
  expiresAt: Date;
  /**
   * The `iat` claim. Compared with the moment the password last changed, so a
   * token issued before a reset stops working at the reset rather than fifteen
   * minutes later (`20261005130000`).
   */
  issuedAt: Date;
}

export interface AuthProvider {
  readonly name: string;
  /** Verify a bearer token. Throws AuthError on anything short of valid. */
  verify(token: string): Promise<VerifiedToken>;
}

/**
 * Every authentication failure, with one message.
 *
 * Distinguishing "no such user" from "wrong signature" from "expired" tells an
 * attacker which half of their guess was right. The `reason` is for our logs;
 * the message is what anyone outside sees.
 */
export class AuthError extends AppError {
  readonly code = 'UNAUTHENTICATED';
  override readonly expose = true;

  constructor(
    readonly reason:
      | 'missing'
      | 'malformed'
      | 'invalid_signature'
      | 'expired'
      | 'wrong_audience'
      | 'no_membership'
      | 'no_username'
      | 'credentials_changed',
  ) {
    super('Kimlik doğrulanamadı.');
  }
}

/** Raised when a caller is authenticated but not permitted to do this. */
export class ForbiddenError extends AppError {
  readonly code = 'FORBIDDEN';
  override readonly expose = true;
}

/**
 * Raised when the firm's trial or subscription has lapsed.
 *
 * Its own error, not a ForbiddenError, because the answer is different in kind:
 * nothing is wrong with who the caller is, and the way out is a subscription
 * rather than a different account. The panel needs to tell those apart to show
 * the right screen, so the wire tells them apart - 402 rather than 403.
 *
 * Nothing is deleted when this starts being thrown. The firm, its drafts and
 * its settings are where they were; a firm that subscribes in March finds its
 * work waiting.
 */
export class SubscriptionRequiredError extends AppError {
  readonly code = 'SUBSCRIPTION_REQUIRED';
  override readonly expose = true;

  constructor(
    readonly state: SubscriptionState,
    message = 'Deneme süreniz sona erdi. Devam etmek için abonelik başlatmanız gerekiyor; ' +
      'büronuzun verileri duruyor ve abonelik başlattığınızda kaldığınız yerden devam edersiniz.',
  ) {
    super(message);
  }
}

/**
 * Raised when the caller has not accepted a text they have to accept.
 *
 * Its own error, like `SubscriptionRequiredError`, because the answer is
 * different in kind again: nothing is wrong with who they are and nothing is
 * expired - there is a document in front of them. The panel needs to tell the
 * three apart to show the right screen, so the wire tells them apart: 401, 402
 * and 451.
 *
 * 451 rather than 403. The status exists for "unavailable for legal reasons",
 * and that is exactly the state: the request is refused because the law requires
 * something first, not because the caller lacks a permission.
 */
export class LegalAcceptanceRequiredError extends AppError {
  readonly code = 'LEGAL_ACCEPTANCE_REQUIRED';
  override readonly expose = true;

  constructor(
    readonly pending: readonly LegalDocument[],
    message = 'Devam etmeden önce okumanız gereken metinler var.',
  ) {
    super(message);
  }
}

/**
 * Roles that may connect or disconnect the firm's sending mailbox.
 *
 * The owner alone. Connecting a mailbox grants this system the standing ability
 * to send mail as the firm, indefinitely - that is a decision about the firm's
 * identity, not part of preparing a draft, and every lawyer in a busy office
 * having it is one phishing email away from a problem.
 */
export const MAILBOX_ADMIN_ROLES: readonly MembershipRole[] = ['owner'];

/** Roles that may approve a draft. An assistant prepares; a lawyer signs. */
export const APPROVER_ROLES: readonly MembershipRole[] = ['owner', 'lawyer'];

export function requireRole(
  user: AuthenticatedUser,
  allowed: readonly MembershipRole[],
  action: string,
): void {
  if (!allowed.includes(user.role)) {
    throw new ForbiddenError(`"${user.role}" rolü ${action} işlemini yapamaz.`);
  }
}

/**
 * Pull a bearer token out of an Authorization header.
 *
 * Deliberately strict: the scheme must be exactly `Bearer`, case-insensitively,
 * with one space. Accepting sloppier forms is how a proxy's oddity becomes an
 * accidental bypass.
 */
export function bearerToken(header: string | undefined | null): string {
  if (!header) throw new AuthError('missing');
  const match = /^Bearer ([A-Za-z0-9._~+/=-]+)$/i.exec(header.trim());
  const token = match?.[1];
  if (!token) throw new AuthError('malformed');
  return token;
}
