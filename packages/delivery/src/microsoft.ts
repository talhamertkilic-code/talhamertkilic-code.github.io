import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AccessToken, FetchLike } from './gmail.js';
import { buildMimeMessage, type OutboundEmail } from './message.js';
import { EmailSendError, type EmailSender, type SendResult } from './sender.js';

/**
 * Outlook and Microsoft 365, through Microsoft Graph with `Mail.Send` and
 * nothing else.
 *
 * The same bargain as Gmail (CLAUDE.md red line #7): we ask to send, never to
 * read. `Mail.Read`, `Mail.ReadWrite` and every other scope that would put a
 * law firm's correspondence inside our grant are never requested, and a grant
 * that comes back carrying one is refused here and again by the database's
 * CHECK on `email_accounts.scopes_granted`.
 *
 * Three things differ from Google, and each is handled where it bites:
 *
 * - The consent endpoint is per tenant. `common` lets a firm on Microsoft 365
 *   and a lawyer on a personal Outlook.com address connect through the same
 *   app registration.
 * - Refresh tokens rotate. Every refresh may return a new one, and the caller
 *   is told so it can seal and store it; keeping the first token until it ages
 *   out is how a mailbox stops sending ninety days after it was connected.
 * - `sendMail` answers 202 with no body, so there is no provider id to keep as
 *   the ETK evidence. The message goes as MIME we built, with a Message-ID we
 *   chose, and that Message-ID is the evidence - the same header the client's
 *   mail server records.
 */

export const MICROSOFT_SEND_SCOPE = 'https://graph.microsoft.com/Mail.Send';

/** Exactly what we ask for. `offline_access` is what makes a refresh token; `openid email` say which address consented. */
export const MICROSOFT_REQUESTED_SCOPES = ['openid', 'email', 'offline_access', MICROSOFT_SEND_SCOPE] as const;

/**
 * What a grant may come back holding. `profile` and `User.Read` are the basic
 * sign-in scopes a tenant may consent to on its own for any app; they read the
 * signed-in person's name, never their mail. Anything else is refused.
 */
const ACCEPTABLE_GRANTED = new Set<string>([
  ...MICROSOFT_REQUESTED_SCOPES,
  'profile',
  'https://graph.microsoft.com/User.Read',
]);

const GRAPH = 'https://graph.microsoft.com/';
const SEND_ENDPOINT = 'https://graph.microsoft.com/v1.0/me/sendMail';

function authority(tenant: string): string {
  // A tenant is a GUID, a verified domain, or one of the three aliases. Anything
  // else would be spliced into a URL we then send a client secret to.
  if (!/^(common|organizations|consumers|[0-9a-f-]{36}|[a-z0-9.-]+\.[a-z]{2,})$/i.test(tenant)) {
    throw new Error(`not a Microsoft tenant: ${tenant}`);
  }
  return `https://login.microsoftonline.com/${tenant}/oauth2/v2.0`;
}

/** Microsoft returns Graph scopes with or without the resource prefix; we store the full form. */
export function normaliseMicrosoftScope(scope: string): string {
  const trimmed = scope.trim();
  if (trimmed.includes('://') || ['openid', 'email', 'profile', 'offline_access'].includes(trimmed)) return trimmed;
  return `${GRAPH}${trimmed}`;
}

export interface MicrosoftConsentUrlOptions {
  tenant: string;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  loginHint?: string | undefined;
}

/**
 * Where to send the firm owner to grant consent.
 *
 * `prompt=select_account` rather than `consent`: Microsoft issues a refresh
 * token whenever `offline_access` is granted, so there is no need to force the
 * consent screen on every reconnect - but a lawyer signed in to a personal
 * account in the same browser must be able to pick the firm's.
 */
export function buildMicrosoftConsentUrl(options: MicrosoftConsentUrlOptions): string {
  const params = new URLSearchParams({
    client_id: options.clientId,
    redirect_uri: options.redirectUri,
    response_type: 'code',
    response_mode: 'query',
    scope: MICROSOFT_REQUESTED_SCOPES.join(' '),
    prompt: 'select_account',
    state: options.state,
    code_challenge: options.codeChallenge,
    code_challenge_method: 'S256',
  });
  if (options.loginHint) params.set('login_hint', options.loginHint);
  return `${authority(options.tenant)}/authorize?${params.toString()}`;
}

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  expires_in: z.number().int().positive(),
  scope: z.string().optional(),
  token_type: z.string().optional(),
  id_token: z.string().optional(),
});

export interface MicrosoftExchangeResult {
  refreshToken: string;
  accessToken: string;
  grantedScopes: string[];
  emailAddress: string;
}

/**
 * The granted scopes, checked both ways: everything sending needs is there, and
 * nothing is there that we did not ask for or cannot live with.
 */
function checkGrantedScopes(raw: string | undefined): string[] {
  const granted = [...new Set((raw ?? '').split(' ').filter(Boolean).map(normaliseMicrosoftScope))];
  if (!granted.includes(MICROSOFT_SEND_SCOPE)) {
    throw new EmailSendError('The consent screen did not grant Mail.Send, which sending needs.', false);
  }
  const extra = granted.filter((s) => !ACCEPTABLE_GRANTED.has(s));
  if (extra.length > 0) {
    throw new EmailSendError(
      `Microsoft granted scopes we did not ask for: ${extra.join(', ')}. Refusing to store this grant.`,
      false,
    );
  }
  // offline_access is not always echoed back; it is implied by the refresh token.
  return granted;
}

/**
 * The address that consented, from the id token. Unverified, for the same
 * reason and under the same condition as Google's (see `oauth.ts`): it came
 * back over TLS from the token endpoint, in answer to a request carrying our
 * client secret, and never passed through a browser.
 *
 * `email` is the mailbox's primary address when Microsoft has one to give;
 * `preferred_username` is the sign-in name, which is the address for nearly
 * everyone and the fallback for the rest.
 */
function emailFromIdToken(idToken: string | undefined): string | null {
  const payload = idToken?.split('.')[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
    for (const claim of [claims['email'], claims['preferred_username']]) {
      if (typeof claim === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(claim)) return claim.toLowerCase();
    }
    return null;
  } catch {
    return null;
  }
}

export interface MicrosoftExchangeOptions {
  tenant: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  code: string;
  codeVerifier: string;
  fetch?: FetchLike;
}

export async function exchangeMicrosoftCode(options: MicrosoftExchangeOptions): Promise<MicrosoftExchangeResult> {
  const doFetch = options.fetch ?? ((url, init) => fetch(url, init));
  const response = await doFetch(`${authority(options.tenant)}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: options.clientId,
      client_secret: options.clientSecret,
      redirect_uri: options.redirectUri,
      grant_type: 'authorization_code',
      code: options.code,
      code_verifier: options.codeVerifier,
      scope: MICROSOFT_REQUESTED_SCOPES.join(' '),
    }).toString(),
  });

  const text = await response.text();
  if (!response.ok) {
    // Not echoed: the body can repeat the code.
    throw new EmailSendError(`Microsoft refused the authorization code (${response.status}).`, false, response.status);
  }

  const parsed = tokenResponseSchema.safeParse(JSON.parse(text));
  if (!parsed.success) throw new EmailSendError('Microsoft returned a token response we do not understand.', false);
  if (!parsed.data.refresh_token) {
    throw new EmailSendError(
      'Microsoft returned no refresh token, so the connection would stop working within the hour.',
      false,
    );
  }

  const grantedScopes = checkGrantedScopes(parsed.data.scope);
  const emailAddress = emailFromIdToken(parsed.data.id_token);
  if (!emailAddress) throw new EmailSendError('Could not read which address granted consent.', false);

  return {
    refreshToken: parsed.data.refresh_token,
    accessToken: parsed.data.access_token,
    grantedScopes,
    emailAddress,
  };
}

export interface MicrosoftRefreshOptions {
  tenant: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  fetch?: FetchLike;
  now?: () => Date;
}

export interface MicrosoftAccessToken extends AccessToken {
  /**
   * The refresh token Microsoft rotated to, when it rotated. The caller seals
   * and stores it; the old one stops being the one to keep.
   */
  rotatedRefreshToken?: string | undefined;
}

/**
 * A short-lived access token from the stored refresh token.
 *
 * `invalid_grant` - revoked, password changed, token expired from disuse, or a
 * tenant admin removed the app - is the one failure a retry cannot fix, and is
 * reported as needing a reconnect, as Gmail's is.
 */
export async function refreshMicrosoftToken(options: MicrosoftRefreshOptions): Promise<MicrosoftAccessToken> {
  const doFetch = options.fetch ?? ((url, init) => fetch(url, init));
  const now = options.now ?? (() => new Date());

  const response = await doFetch(`${authority(options.tenant)}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: options.clientId,
      client_secret: options.clientSecret,
      refresh_token: options.refreshToken,
      grant_type: 'refresh_token',
      scope: MICROSOFT_REQUESTED_SCOPES.join(' '),
    }).toString(),
  });

  const text = await response.text();
  if (!response.ok) {
    const dead = response.status === 400 && /invalid_grant|interaction_required/.test(text);
    throw new EmailSendError(
      `Microsoft token refresh failed (${response.status}): ${text.slice(0, 200)}`,
      !dead && response.status >= 500,
      response.status,
      dead || response.status === 401,
    );
  }

  const parsed = tokenResponseSchema.safeParse(JSON.parse(text));
  if (!parsed.success) {
    throw new EmailSendError(`Microsoft token response was not the shape we expect: ${parsed.error.message}`, false);
  }

  const rotated = parsed.data.refresh_token;
  return {
    accessToken: parsed.data.access_token,
    expiresAt: new Date(now().getTime() + (parsed.data.expires_in - 60) * 1000),
    scopes: (parsed.data.scope ?? '').split(' ').filter(Boolean).map(normaliseMicrosoftScope),
    rotatedRefreshToken: rotated && rotated !== options.refreshToken ? rotated : undefined,
  };
}

export interface MicrosoftSenderOptions {
  accessToken: string;
  fetch?: FetchLike;
  now?: () => Date;
  /** Fixed only in tests; production wants a fresh id per message. */
  messageIdSeed?: string;
}

export function createMicrosoftSender(options: MicrosoftSenderOptions): EmailSender {
  const doFetch = options.fetch ?? ((url, init) => fetch(url, init));
  const now = options.now ?? (() => new Date());

  return {
    provider: 'microsoft',
    async send(email: OutboundEmail): Promise<SendResult> {
      const seed = options.messageIdSeed ?? randomUUID();
      const domain = email.messageIdDomain ?? email.from.address.split('@')[1] ?? 'localhost';
      const mime = buildMimeMessage(email, { now: now(), messageIdSeed: seed });

      // MIME rather than Graph's JSON message: the JSON form accepts only
      // custom headers that start with "X-", and List-Unsubscribe with its
      // one-click companion is required of a commercial message (ETK, and the
      // large mailbox providers since 2024). Graph takes MIME as base64 text.
      const response = await doFetch(SEND_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${options.accessToken}`,
          'Content-Type': 'text/plain',
        },
        body: Buffer.from(mime, 'utf8').toString('base64'),
      });

      if (response.status !== 202 && !response.ok) {
        const text = await response.text();
        // The From we set is the address the account consented with. When that
        // is not the mailbox's own primary address - a sign-in name that is not
        // an address of the mailbox - Exchange refuses it. Reconnecting the same
        // account would not help, so this is not reported as needing one; it
        // needs the firm to connect the mailbox whose address it sends from.
        if (response.status === 403 && text.includes('ErrorSendAsDenied')) {
          throw new EmailSendError(
            'Microsoft refused to send from the connected address (ErrorSendAsDenied): it is not the ' +
              'primary address of the mailbox that consented. Connect the mailbox the firm sends from.',
            false,
            response.status,
            false,
          );
        }
        throw new EmailSendError(
          `Microsoft Graph send failed (${response.status}): ${text.slice(0, 200)}`,
          response.status === 429 || response.status >= 500,
          response.status,
          response.status === 401 || response.status === 403,
        );
      }

      // 202 Accepted, no body: our Message-ID is the evidence.
      return { providerMessageId: `<${seed}@${domain}>` };
    },
  };
}
