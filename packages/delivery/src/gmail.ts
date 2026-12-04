import { z } from 'zod';
import { buildMimeMessage, toBase64Url, type OutboundEmail } from './message.js';
import { EmailSendError, type EmailSender, type SendResult } from './sender.js';

/**
 * Gmail, using `gmail.send` and nothing else.
 *
 * The scope matters more than the code. `gmail.send` is classified sensitive;
 * `gmail.compose` is restricted and drags an annual CASA security audit onto the
 * product, and the read scopes would put a law firm's entire correspondence
 * inside our OAuth grant. We ask to send. That is the whole permission
 * (CLAUDE.md red line #7), and the database refuses to store an account whose
 * grant came back wider.
 */

export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';

const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const SEND_ENDPOINT = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

/** Injected so tests never reach Google (CLAUDE.md test rules). */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Google's answers are outside data and are parsed rather than trusted
 * (CLAUDE.md conventions). A shape we did not expect is a failure, not a value
 * that flows onwards and breaks somewhere less obvious.
 */
const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
  scope: z.string().optional(),
  token_type: z.string().optional(),
});

const sendResponseSchema = z.object({
  id: z.string().min(1),
  threadId: z.string().optional(),
});

export interface AccessToken {
  accessToken: string;
  expiresAt: Date;
  /** What Google says the grant covers now; may be narrower than at consent. */
  scopes: string[];
}

export interface RefreshOptions {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  fetch?: FetchLike;
  now?: () => Date;
}

/**
 * Exchange the stored refresh token for a short-lived access token.
 *
 * `invalid_grant` is called out separately because it is the one failure a
 * retry cannot fix: the firm revoked access, changed their password, or the
 * token expired from disuse. Retrying it presents a dead credential to Google
 * over and over, which is how an OAuth client gets flagged; the only real fix is
 * a person reconnecting the mailbox.
 */
export async function refreshAccessToken(options: RefreshOptions): Promise<AccessToken> {
  const doFetch = options.fetch ?? ((url, init) => fetch(url, init));
  const now = options.now ?? (() => new Date());

  const response = await doFetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: options.clientId,
      client_secret: options.clientSecret,
      refresh_token: options.refreshToken,
      grant_type: 'refresh_token',
    }).toString(),
  });

  const text = await response.text();

  if (!response.ok) {
    const dead = response.status === 400 && text.includes('invalid_grant');
    throw new EmailSendError(
      `Gmail token refresh failed (${response.status}): ${text.slice(0, 200)}`,
      !dead && response.status >= 500,
      response.status,
      dead || response.status === 401,
    );
  }

  const parsed = tokenResponseSchema.safeParse(JSON.parse(text));
  if (!parsed.success) {
    throw new EmailSendError(
      `Gmail token response was not the shape we expect: ${parsed.error.message}`,
      false,
      response.status,
    );
  }

  return {
    accessToken: parsed.data.access_token,
    // A minute of headroom, so a token does not expire between the check and the
    // send on a slow request.
    expiresAt: new Date(now().getTime() + (parsed.data.expires_in - 60) * 1000),
    scopes: parsed.data.scope?.split(' ').filter(Boolean) ?? [],
  };
}

export interface GmailSenderOptions {
  accessToken: string;
  fetch?: FetchLike;
  now?: () => Date;
  /** Fixed only in tests; production wants a fresh id per message. */
  messageIdSeed?: string;
}

export function createGmailSender(options: GmailSenderOptions): EmailSender {
  const doFetch = options.fetch ?? ((url, init) => fetch(url, init));
  const now = options.now ?? (() => new Date());

  return {
    provider: 'gmail',
    async send(email: OutboundEmail): Promise<SendResult> {
      const raw = toBase64Url(
        buildMimeMessage(email, {
          now: now(),
          ...(options.messageIdSeed ? { messageIdSeed: options.messageIdSeed } : {}),
        }),
      );

      const response = await doFetch(SEND_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${options.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ raw }),
      });

      const text = await response.text();

      if (!response.ok) {
        throw new EmailSendError(
          `Gmail send failed (${response.status}): ${text.slice(0, 200)}`,
          isRetryable(response.status),
          response.status,
          response.status === 401 || response.status === 403,
        );
      }

      const parsed = sendResponseSchema.safeParse(JSON.parse(text));
      if (!parsed.success) {
        // Gmail accepted the message but we cannot read its id. Retrying would
        // send it a second time, which a client notices; the send is recorded as
        // failed-without-retry and a person decides.
        throw new EmailSendError(
          `Gmail accepted the message but returned an unreadable response: ${parsed.error.message}`,
          false,
          response.status,
        );
      }

      return { providerMessageId: parsed.data.id };
    },
  };
}

/**
 * 429 and 5xx are Google being busy. 401 and 403 mean the grant is gone or the
 * daily limit is spent, and both need a person rather than another attempt. 400
 * means we built the message wrong, which will not improve on its own.
 */
function isRetryable(status: number): boolean {
  return status === 429 || status >= 500;
}
