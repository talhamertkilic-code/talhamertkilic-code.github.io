import {
  AuthError,
  ForbiddenError,
  LegalAcceptanceRequiredError,
  PANEL_LEGAL_DOCUMENTS,
  SubscriptionRequiredError,
  bearerToken,
  type AuthProvider,
  type AuthenticatedUser,
} from '@mr/core';
import { resolveMembership, type Database } from '@mr/db';
import type { HttpResponse } from './unsubscribe.js';

/**
 * Who is calling, which firm they are in, and whether they may proceed at all.
 *
 * Every authenticated route starts here, and the three gates are closed by
 * default on purpose. A gate each route has to remember to close is a gate that
 * will be open on the route somebody adds next month - the whole product was
 * free until 2026-09-17 for exactly that reason, and the KVKK notice was a link
 * in a footer until 2026-09-25 for the same one.
 *
 *   authentication  the token is ours, unexpired, and names a user
 *   membership      that user belongs to a firm that has not been closed
 *   subscription    the firm's trial or subscription is live
 *   legal           the person has accepted the current texts
 *
 * Lived in oauth-routes.ts until the mailbox stopped being an OAuth grant. It
 * was never about OAuth; it was in the first file that needed it.
 */

export interface AuthDeps {
  db: Database;
  auth: AuthProvider;
  log?: (event: Record<string, unknown>) => void;
}

export interface AuthenticateOptions {
  /**
   * Let a firm whose subscription has lapsed through.
   *
   * For the handful of things that must keep working when they stop paying:
   * seeing what they are on, closing the account, disconnecting the mailbox,
   * answering a client's KVKK request. Each caller passes it and says why.
   */
  allowLapsed?: boolean;
  /**
   * Let somebody through who has not accepted the current texts.
   *
   * Exactly three routes do: `GET /ben`, which is how the panel learns what is
   * outstanding; `POST /yasal/kabul`, which is how they accept it; and closing
   * the account, because refusing to let somebody leave until they accept a
   * contract would be the wrong way round.
   */
  allowPendingLegal?: boolean;
}

/**
 * Verify a bearer token and resolve it to a firm.
 *
 * Two steps, deliberately: the token says who the caller is, and the database
 * says which firm they belong to. Reading the tenant from a claim would let the
 * client pick it, and the whole isolation model rests on this value being one we
 * looked up rather than one we were handed.
 */
export async function authenticate(
  deps: Pick<AuthDeps, 'db' | 'auth'>,
  authorization: string | undefined,
  options: AuthenticateOptions = {},
): Promise<AuthenticatedUser> {
  const verified = await deps.auth.verify(bearerToken(authorization));
  const membership = await resolveMembership(deps.db, verified.subject);
  if (!membership) throw new AuthError('no_membership');

  const subscription = {
    planKey: membership.planKey,
    status: membership.subscriptionStatus,
    endsAt: membership.periodEnd,
    live: membership.subscriptionLive,
  };

  if (!options.allowLapsed && !subscription.live) {
    throw new SubscriptionRequiredError(subscription);
  }

  // Only the two personal texts stand between signing in and using the panel.
  // The DPA is the firm's and is asked for where it bites - the first client -
  // because a Solo firm never needs it and stopping them at the door over a
  // contract about data they do not hold would be nonsense.
  const pending = membership.pendingLegal.filter((document) =>
    PANEL_LEGAL_DOCUMENTS.includes(document),
  );
  if (!options.allowPendingLegal && pending.length > 0) {
    throw new LegalAcceptanceRequiredError(pending);
  }

  return {
    userId: membership.userId,
    username: membership.username,
    orgId: membership.orgId,
    role: membership.role,
    subscription,
    pendingLegal: membership.pendingLegal,
  };
}

function json(status: number, payload: Record<string, unknown>): HttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    headers: { 'Cache-Control': 'no-store, private' },
  };
}

/**
 * Turn an auth failure into a response.
 *
 * Four shapes, and the distinctions are the ones the panel has to act on: sign
 * in again, subscribe, accept something, or you may not do this. None of them
 * carries detail about *why* the token was refused - which half of a guess was
 * right is what a guesser is trying to learn.
 */
export function authErrorResponse(error: unknown): HttpResponse | null {
  if (error instanceof AuthError) {
    return json(401, { error: 'Kimlik doğrulanamadı.' });
  }
  if (error instanceof SubscriptionRequiredError) {
    // 402 rather than 403: nothing is wrong with who the caller is, and the way
    // out is a subscription. The panel shows a different screen for each.
    return json(402, {
      error: error.message,
      abonelik: {
        paket: error.state.planKey,
        durum: error.state.status,
        bitis: error.state.endsAt?.toISOString() ?? null,
      },
      // Said plainly, because it is the first thing a firm in this state asks.
      verilerTr: 'Büronuzun taslakları, takip listesi ve ayarları silinmedi.',
    });
  }
  if (error instanceof LegalAcceptanceRequiredError) {
    // 451: unavailable for legal reasons, which is exactly the state. The
    // request is refused because the law requires something first, not because
    // the caller lacks a permission.
    return json(451, {
      error: error.message,
      bekleyenMetinler: error.pending,
      eylem: 'yasal-kabul',
      notTr:
        'Panele girmeden önce KVKK Aydınlatma Metni ve Kullanım Koşulları’nı onaylamanız gerekiyor. ' +
        'Onay kaydı büronuz adına saklanır.',
    });
  }
  if (error instanceof ForbiddenError) {
    return json(403, { error: error.message });
  }
  return null;
}
