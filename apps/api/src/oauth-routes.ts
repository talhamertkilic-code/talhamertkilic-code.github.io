import {
  AuthError,
  ForbiddenError,
  SubscriptionRequiredError,
  MAILBOX_ADMIN_ROLES,
  bearerToken,
  requireRole,
  sealToken,
  type AuthProvider,
  type AuthenticatedUser,
} from '@mr/core';
import {
  beginOAuthFlow,
  connectMailbox,
  consumeOAuthState,
  resolveMembership,
  revokeMailbox,
  type Database,
} from '@mr/db';
import {
  buildConsentUrl,
  buildMicrosoftConsentUrl,
  createFlowSecrets,
  exchangeCode,
  exchangeMicrosoftCode,
  sha256,
} from '@mr/delivery';
import type { HttpResponse } from './unsubscribe.js';

/**
 * Connecting a firm's sending mailbox.
 *
 * The whole design turns on one asymmetry. The *start* of the flow is an
 * authenticated request from the firm's owner. The *callback* is a browser
 * redirect from Google, on a different origin, carrying no session at all - so
 * the only thing linking it back to a firm is the `state` parameter.
 *
 * That makes state a credential, not a nonce, and it is treated as one: 32
 * random bytes, stored as a hash so a leak of the table is not a leak of the
 * value, redeemable exactly once, and dead after ten minutes. Get that wrong and
 * the callback becomes an endpoint that attaches any Google account to any law
 * firm on the platform - after which every client email that firm sends leaves
 * through an attacker's mailbox.
 */

export interface OAuthDeps {
  db: Database;
  auth: AuthProvider;
  clientId: string;
  clientSecret: string;
  /** Must match the Google console entry exactly, character for character. */
  redirectUri: string;
  /** Where the browser lands after the callback, success or failure. */
  appUrl: string;
  encryptionKey: Buffer;
  tokenKeyVersion?: number;
  log?: (event: Record<string, unknown>) => void;
}

/** The same, for the Microsoft app registration, which also names a tenant. */
export interface MicrosoftOAuthDeps extends OAuthDeps {
  /** `common`, `organizations`, `consumers`, a tenant id or a verified domain. */
  tenant: string;
}

/**
 * Verify a bearer token and resolve it to a firm.
 *
 * Two steps, deliberately: the provider says who the caller is, and the database
 * says which firm they belong to. Reading the tenant from a claim would let the
 * client pick it.
 */
export async function authenticate(
  deps: Pick<OAuthDeps, 'db' | 'auth'>,
  authorization: string | undefined,
  options: { allowLapsed?: boolean } = {},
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

  // Closed by default. A gate each route has to remember to close is a gate
  // that will be open on the route somebody adds next month - and the whole
  // product was free until 2026-09-17 for exactly that reason. The handful of
  // things a lapsed firm must still be able to do pass `allowLapsed` and say
  // why they do.
  if (!options.allowLapsed && !subscription.live) {
    throw new SubscriptionRequiredError(subscription);
  }

  return {
    userId: membership.userId,
    email: membership.email,
    orgId: membership.orgId,
    role: membership.role,
    subscription,
  };
}

function redirect(location: string): HttpResponse {
  return {
    status: 302,
    contentType: 'text/plain; charset=utf-8',
    body: '',
    headers: { Location: location, 'Cache-Control': 'no-store' },
  };
}

function json(status: number, payload: Record<string, unknown>): HttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    headers: { 'Cache-Control': 'no-store' },
  };
}

/**
 * Begin the flow: authenticate, check the role, mint the secrets, hand back the
 * consent URL.
 *
 * Returns the URL rather than redirecting, so the caller is an API client rather
 * than a browser following a chain. A 302 from an endpoint that requires an
 * Authorization header is a shape that only works by accident.
 */
export async function startGoogleFlow(
  deps: OAuthDeps,
  authorization: string | undefined,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  // Connecting a mailbox grants standing authority to send as the firm. That is
  // a decision about the firm's identity, not part of preparing a draft.
  requireRole(user, MAILBOX_ADMIN_ROLES, 'posta kutusu bağlama');

  const secrets = createFlowSecrets();
  await beginOAuthFlow(deps.db, {
    stateHash: secrets.stateHash,
    orgId: user.orgId,
    userId: user.userId,
    provider: 'gmail',
    pkceVerifier: secrets.codeVerifier,
  });

  deps.log?.({ event: 'oauth_started', orgId: user.orgId, provider: 'gmail' });

  return json(200, {
    // The state is in this URL and nowhere else we keep.
    consentUrl: buildConsentUrl({
      clientId: deps.clientId,
      redirectUri: deps.redirectUri,
      state: secrets.state,
      codeChallenge: secrets.codeChallenge,
      loginHint: user.email,
    }),
  });
}

/**
 * A single message for every way the callback can fail.
 *
 * Unknown state, expired state, replayed state, a code Google refused - all the
 * same. Distinguishing them would tell whoever is probing which of their guesses
 * was closest, and none of the differences is actionable by an honest user, who
 * simply tries again from the app.
 */
function failureRedirect(deps: OAuthDeps): HttpResponse {
  return redirect(`${deps.appUrl.replace(/\/+$/, '')}/ayarlar/posta?durum=hata`);
}

export interface CallbackParams {
  code?: string | undefined;
  state?: string | undefined;
  /** Google sends this when the user declines. */
  error?: string | undefined;
}

/**
 * Finish the flow.
 *
 * Every step below can fail, and every failure lands on the same page. What must
 * never happen is a partial success - a state consumed and a token not stored,
 * or worse, a token stored against a firm that did not ask for it.
 */
export async function completeGoogleFlow(
  deps: OAuthDeps,
  params: CallbackParams,
): Promise<HttpResponse> {
  if (params.error || !params.code || !params.state) {
    deps.log?.({ event: 'oauth_callback_rejected', reason: params.error ?? 'missing_parameters' });
    return failureRedirect(deps);
  }

  // Redeeming the state is what establishes which firm this belongs to, and it
  // happens before anything else. A replayed or expired callback stops here.
  const flow = await consumeOAuthState(deps.db, sha256(params.state));
  // A state minted for the other provider is spent and refused, not honoured:
  // each callback exchanges codes at one token endpoint only.
  if (!flow || flow.provider !== 'gmail') {
    deps.log?.({ event: 'oauth_callback_rejected', reason: flow ? 'provider_mismatch' : 'state_not_redeemable' });
    return failureRedirect(deps);
  }

  try {
    const grant = await exchangeCode({
      clientId: deps.clientId,
      clientSecret: deps.clientSecret,
      redirectUri: deps.redirectUri,
      code: params.code,
      codeVerifier: flow.pkceVerifier,
    });

    // Sealed against the org that began the flow, so a ciphertext moved to
    // another firm's row fails to open rather than letting them send as this one.
    const ciphertext = sealToken(grant.refreshToken, deps.encryptionKey, {
      aad: flow.orgId,
      keyVersion: deps.tokenKeyVersion ?? 1,
    });

    const result = await connectMailbox(deps.db, flow.orgId, {
      userId: flow.userId,
      provider: 'gmail',
      emailAddress: grant.emailAddress,
      refreshTokenCiphertext: ciphertext,
      tokenKeyVersion: deps.tokenKeyVersion ?? 1,
      scopesGranted: grant.grantedScopes,
    });

    // Never the address, never the token: the log answers "did a mailbox get
    // connected?" without becoming a place either of them lives.
    deps.log?.({
      event: 'oauth_connected',
      orgId: flow.orgId,
      emailAccountId: result.emailAccountId,
      replacedPrevious: result.replaced,
    });

    return redirect(`${deps.appUrl.replace(/\/+$/, '')}/ayarlar/posta?durum=baglandi`);
  } catch (error) {
    // The state has already been spent, which is correct: a failed exchange must
    // not leave a reusable state behind. The owner starts a fresh flow.
    deps.log?.({
      event: 'oauth_exchange_failed',
      orgId: flow.orgId,
      error: error instanceof Error ? error.message : String(error),
    });
    return failureRedirect(deps);
  }
}

/** Disconnect. Stops us sending; the firm revokes the grant itself at Google. */
export async function disconnectMailbox(
  deps: OAuthDeps,
  authorization: string | undefined,
): Promise<HttpResponse> {
  // Revoking our standing permission to send as the firm outlives the
  // subscription: a firm that has stopped paying may still cut us off.
  const user = await authenticate(deps, authorization, { allowLapsed: true });
  requireRole(user, MAILBOX_ADMIN_ROLES, 'posta kutusu bağlantısını kesme');

  const { revoked } = await revokeMailbox(deps.db, user.orgId, user.userId);
  deps.log?.({ event: 'oauth_revoked', orgId: user.orgId, revoked });

  return json(200, {
    revoked,
    // Said plainly, because it is the half we do not control.
    notTr:
      'Gönderim durduruldu. İzni sağlayıcı tarafında da tamamen kaldırmak için: Google hesaplarında ' +
      'myaccount.google.com/permissions; Microsoft kişisel hesaplarında account.live.com/consent/Manage, ' +
      'iş hesaplarında myapplications.microsoft.com.',
  });
}

/**
 * Begin the Microsoft flow. The same contract as Google's: an owner, a state
 * stored only as its hash, PKCE, and a URL handed back rather than a redirect.
 */
export async function startMicrosoftFlow(
  deps: MicrosoftOAuthDeps,
  authorization: string | undefined,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, MAILBOX_ADMIN_ROLES, 'posta kutusu bağlama');

  const secrets = createFlowSecrets();
  await beginOAuthFlow(deps.db, {
    stateHash: secrets.stateHash,
    orgId: user.orgId,
    userId: user.userId,
    provider: 'microsoft',
    pkceVerifier: secrets.codeVerifier,
  });

  deps.log?.({ event: 'oauth_started', orgId: user.orgId, provider: 'microsoft' });

  return json(200, {
    consentUrl: buildMicrosoftConsentUrl({
      tenant: deps.tenant,
      clientId: deps.clientId,
      redirectUri: deps.redirectUri,
      state: secrets.state,
      codeChallenge: secrets.codeChallenge,
      loginHint: user.email,
    }),
  });
}

/** Finish the Microsoft flow. Every failure lands on the same page, as Google's do. */
export async function completeMicrosoftFlow(
  deps: MicrosoftOAuthDeps,
  params: CallbackParams,
): Promise<HttpResponse> {
  if (params.error || !params.code || !params.state) {
    deps.log?.({ event: 'oauth_callback_rejected', provider: 'microsoft', reason: params.error ?? 'missing_parameters' });
    return failureRedirect(deps);
  }

  const flow = await consumeOAuthState(deps.db, sha256(params.state));
  if (!flow || flow.provider !== 'microsoft') {
    deps.log?.({
      event: 'oauth_callback_rejected',
      provider: 'microsoft',
      reason: flow ? 'provider_mismatch' : 'state_not_redeemable',
    });
    return failureRedirect(deps);
  }

  try {
    const grant = await exchangeMicrosoftCode({
      tenant: deps.tenant,
      clientId: deps.clientId,
      clientSecret: deps.clientSecret,
      redirectUri: deps.redirectUri,
      code: params.code,
      codeVerifier: flow.pkceVerifier,
    });

    const ciphertext = sealToken(grant.refreshToken, deps.encryptionKey, {
      aad: flow.orgId,
      keyVersion: deps.tokenKeyVersion ?? 1,
    });

    const result = await connectMailbox(deps.db, flow.orgId, {
      userId: flow.userId,
      provider: 'microsoft',
      emailAddress: grant.emailAddress,
      refreshTokenCiphertext: ciphertext,
      tokenKeyVersion: deps.tokenKeyVersion ?? 1,
      scopesGranted: grant.grantedScopes,
    });

    deps.log?.({
      event: 'oauth_connected',
      provider: 'microsoft',
      orgId: flow.orgId,
      emailAccountId: result.emailAccountId,
      replacedPrevious: result.replaced,
    });

    return redirect(`${deps.appUrl.replace(/\/+$/, '')}/ayarlar/posta?durum=baglandi`);
  } catch (error) {
    deps.log?.({
      event: 'oauth_exchange_failed',
      provider: 'microsoft',
      orgId: flow.orgId,
      error: error instanceof Error ? error.message : String(error),
    });
    return failureRedirect(deps);
  }
}

/**
 * Turn an auth failure into a response.
 *
 * 401 and 403 are the only two shapes, and neither carries detail: which half of
 * a guess was right is what a guesser is trying to learn.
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
  if (error instanceof ForbiddenError) {
    return json(403, { error: error.message });
  }
  return null;
}
