import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { FetchLike } from './gmail.js';
import { EmailSendError } from './sender.js';

/**
 * The Google authorization-code flow, as pure functions.
 *
 * No database, no HTTP server, no tenant: this module builds the consent URL,
 * checks what came back, and exchanges a code for a refresh token. Everything
 * that needs to know *which firm* is asking lives in the API, and everything
 * that needs to store the result lives in @mr/db - the same separation the rest
 * of `packages/delivery` keeps.
 */

/**
 * Exactly what we ask for, and nothing else.
 *
 * `gmail.send` is classified sensitive; the read scopes would put a law firm's
 * whole correspondence inside our grant, and `gmail.compose` is restricted and
 * drags an annual CASA security audit onto the product (CLAUDE.md red line #7).
 * `userinfo.email` is here only so we know which address was connected.
 */
export const REQUESTED_SCOPES = [
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/userinfo.email',
] as const;

const AUTHORIZE_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

export interface FlowSecrets {
  /** Sent to Google. Random, unguessable, and single-use at the callback. */
  state: string;
  /** SHA-256 of the state; what the database stores, so a leak of the table is not a leak of the credential. */
  stateHash: string;
  /** PKCE. Kept by us, sent only at the token exchange. */
  codeVerifier: string;
  codeChallenge: string;
}

/** Fresh secrets for one handshake. */
export function createFlowSecrets(random: (n: number) => Buffer = randomBytes): FlowSecrets {
  const state = random(32).toString('base64url');
  const codeVerifier = random(64).toString('base64url');

  return {
    state,
    stateHash: sha256(state),
    codeVerifier,
    codeChallenge: createHash('sha256').update(codeVerifier, 'ascii').digest('base64url'),
  };
}

export function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export interface ConsentUrlOptions {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  /** Pre-fills the account chooser. A hint only; the user may pick another. */
  loginHint?: string | undefined;
}

/**
 * Where to send the firm owner to grant consent.
 *
 * `access_type=offline` with `prompt=consent` is what actually produces a
 * refresh token. Google returns one only on the first consent for a client,
 * so without the explicit prompt a firm that reconnects gets an access token
 * that expires in an hour and a mailbox that silently stops sending.
 */
export function buildConsentUrl(options: ConsentUrlOptions): string {
  const params = new URLSearchParams({
    client_id: options.clientId,
    redirect_uri: options.redirectUri,
    response_type: 'code',
    scope: REQUESTED_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    state: options.state,
    code_challenge: options.codeChallenge,
    code_challenge_method: 'S256',
    include_granted_scopes: 'false',
  });
  if (options.loginHint) params.set('login_hint', options.loginHint);

  return `${AUTHORIZE_ENDPOINT}?${params.toString()}`;
}

const exchangeResponseSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  expires_in: z.number().int().positive(),
  scope: z.string().optional(),
  token_type: z.string().optional(),
  /** Present because we asked for userinfo.email. */
  id_token: z.string().optional(),
});

export interface ExchangeResult {
  refreshToken: string;
  accessToken: string;
  grantedScopes: string[];
  /** The address that granted consent, read from the id token. */
  emailAddress: string;
}

export interface ExchangeOptions {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  code: string;
  codeVerifier: string;
  fetch?: FetchLike;
}

/**
 * Turn an authorization code into a stored-forever refresh token.
 *
 * Two checks here are the reason this is not three lines of fetch.
 *
 * A missing refresh token is a failure, not a partial success: without one the
 * connection works for an hour and then stops, and the firm discovers it when a
 * client does not receive something. Better to refuse the connection outright.
 *
 * And the granted scopes are compared against what we asked for. A consent
 * screen is a UI, and a user can decline part of it; storing a grant that cannot
 * send would produce exactly the same silent failure at a less obvious moment.
 * A grant that came back *wider* than we asked is rarer and worse - it means the
 * request was not the one we thought we made - and is refused too.
 */
export async function exchangeCode(options: ExchangeOptions): Promise<ExchangeResult> {
  const doFetch = options.fetch ?? ((url, init) => fetch(url, init));

  const response = await doFetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: options.clientId,
      client_secret: options.clientSecret,
      redirect_uri: options.redirectUri,
      grant_type: 'authorization_code',
      code: options.code,
      code_verifier: options.codeVerifier,
    }).toString(),
  });

  const text = await response.text();
  if (!response.ok) {
    // The body can echo the code back. It is a one-time credential, and one that
    // has just failed, but a log is the wrong place for it either way.
    throw new EmailSendError(
      `Google refused the authorization code (${response.status}).`,
      false,
      response.status,
    );
  }

  const parsed = exchangeResponseSchema.safeParse(JSON.parse(text));
  if (!parsed.success) {
    throw new EmailSendError('Google returned a token response we do not understand.', false);
  }

  const refreshToken = parsed.data.refresh_token;
  if (!refreshToken) {
    throw new EmailSendError(
      'Google returned no refresh token, so the connection would stop working within the hour. ' +
        'Revoke the app at myaccount.google.com and connect again.',
      false,
    );
  }

  const grantedScopes = parsed.data.scope?.split(' ').filter(Boolean) ?? [];
  const missing = REQUESTED_SCOPES.filter((s) => !grantedScopes.includes(s));
  if (missing.length > 0) {
    throw new EmailSendError(
      `The consent screen did not grant everything sending needs: ${missing.join(', ')}.`,
      false,
    );
  }

  const extra = grantedScopes.filter((s) => !REQUESTED_SCOPES.includes(s as never));
  if (extra.length > 0) {
    // We asked for two scopes. Anything else means the request that reached
    // Google was not the one this code built.
    throw new EmailSendError(
      `Google granted scopes we did not ask for: ${extra.join(', ')}. Refusing to store this grant.`,
      false,
    );
  }

  const emailAddress = emailFromIdToken(parsed.data.id_token);
  if (!emailAddress) {
    throw new EmailSendError('Could not read which address granted consent.', false);
  }

  return {
    refreshToken,
    accessToken: parsed.data.access_token,
    grantedScopes,
    emailAddress,
  };
}

/**
 * Read the address out of the id token, without verifying it.
 *
 * Deliberate, and safe only because of where this runs: the token arrived over
 * TLS directly from Google's token endpoint in response to a request carrying
 * our client secret. It was not passed through a browser, so there is no
 * attacker in the path to have substituted it. Verifying the signature here
 * would mean fetching and caching Google's JWKS to re-establish something the
 * transport already guarantees.
 *
 * This reasoning does NOT extend to an id token arriving any other way.
 */
function emailFromIdToken(idToken: string | undefined): string | null {
  if (!idToken) return null;
  const payload = idToken.split('.')[1];
  if (!payload) return null;

  try {
    const claims: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    const email = (claims as { email?: unknown }).email;
    return typeof email === 'string' && email.includes('@') ? email : null;
  } catch {
    return null;
  }
}
