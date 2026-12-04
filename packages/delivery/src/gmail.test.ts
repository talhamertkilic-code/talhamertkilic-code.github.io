import { describe, expect, it } from 'vitest';
import { createGmailSender, refreshAccessToken, type FetchLike } from './gmail.js';
import { EmailSendError } from './sender.js';
import type { OutboundEmail } from './message.js';

/**
 * Every test here runs against a fake fetch. Nothing in this suite may reach
 * Google - the same rule that keeps the crawler tests off the institutions'
 * sites (CLAUDE.md test rules).
 */
function fakeFetch(
  reply: { status: number; body: string },
  calls: { url: string; init: RequestInit }[] = [],
): FetchLike {
  return async (url, init) => {
    calls.push({ url, init });
    return new Response(reply.body, { status: reply.status });
  };
}

const email: OutboundEmail = {
  from: { address: 'avukat@buro.av.tr', name: 'Büro Hukuk' },
  to: { address: 'muvekkil@example.com' },
  subject: 'Değişiklik var',
  textBody: 'metin',
  htmlBody: '<p>metin</p>',
  unsubscribeUrl: 'https://example.test/abonelik/t',
};

describe('sending', () => {
  it('posts the message base64url-encoded and returns the provider id', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const sender = createGmailSender({
      accessToken: 'tok',
      fetch: fakeFetch({ status: 200, body: JSON.stringify({ id: 'gmail-1' }) }, calls),
      now: () => new Date('2026-09-08T09:00:00Z'),
      messageIdSeed: 'fixed',
    });

    expect(await sender.send(email)).toEqual({ providerMessageId: 'gmail-1' });

    const call = calls[0];
    expect(call?.url).toContain('/gmail/v1/users/me/messages/send');
    expect((call?.init.headers as Record<string, string>).Authorization).toBe('Bearer tok');

    const raw = (JSON.parse(String(call?.init.body)) as { raw: string }).raw;
    const decoded = Buffer.from(raw, 'base64url').toString('utf8');
    expect(decoded).toContain('List-Unsubscribe-Post: List-Unsubscribe=One-Click');
    expect(decoded).toContain('To: muvekkil@example.com');
  });

  it('retries a rate limit but not a bad request', async () => {
    const limited = createGmailSender({
      accessToken: 't',
      fetch: fakeFetch({ status: 429, body: 'slow down' }),
    });
    await expect(limited.send(email)).rejects.toMatchObject({ retryable: true, status: 429 });

    const malformed = createGmailSender({
      accessToken: 't',
      fetch: fakeFetch({ status: 400, body: 'bad' }),
    });
    await expect(malformed.send(email)).rejects.toMatchObject({ retryable: false });
  });

  /**
   * A revoked grant needs a person, not a longer backoff. Presenting a dead
   * credential to Google over and over is how an OAuth client gets flagged.
   */
  it('asks for a reconnection when the grant is gone', async () => {
    const sender = createGmailSender({
      accessToken: 't',
      fetch: fakeFetch({ status: 401, body: 'unauthorised' }),
    });
    await expect(sender.send(email)).rejects.toMatchObject({
      retryable: false,
      needsReconnect: true,
    });
  });

  /**
   * Gmail took the message; we just cannot read the id back. Retrying would send
   * a second copy, and a client notices a duplicate immediately - so this fails
   * without retrying and a person decides what happened.
   */
  it('does not retry when the message was accepted but the reply is unreadable', async () => {
    const sender = createGmailSender({
      accessToken: 't',
      fetch: fakeFetch({ status: 200, body: JSON.stringify({ unexpected: true }) }),
    });
    await expect(sender.send(email)).rejects.toMatchObject({ retryable: false });
  });
});

describe('token refresh', () => {
  it('exchanges the refresh token and reports the granted scopes', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const token = await refreshAccessToken({
      clientId: 'id',
      clientSecret: 'secret',
      refreshToken: 'refresh',
      now: () => new Date('2026-09-08T09:00:00Z'),
      fetch: fakeFetch(
        {
          status: 200,
          body: JSON.stringify({
            access_token: 'fresh',
            expires_in: 3600,
            scope: 'https://www.googleapis.com/auth/gmail.send',
          }),
        },
        calls,
      ),
    });

    expect(token.accessToken).toBe('fresh');
    expect(token.scopes).toEqual(['https://www.googleapis.com/auth/gmail.send']);
    // A minute of headroom, so a token cannot expire between the check and the send.
    expect(token.expiresAt).toEqual(new Date('2026-09-08T09:59:00Z'));
    expect(String(calls[0]?.init.body)).toContain('grant_type=refresh_token');
  });

  it('treats invalid_grant as needing a reconnection rather than a retry', async () => {
    await expect(
      refreshAccessToken({
        clientId: 'id',
        clientSecret: 'secret',
        refreshToken: 'dead',
        fetch: fakeFetch({ status: 400, body: JSON.stringify({ error: 'invalid_grant' }) }),
      }),
    ).rejects.toMatchObject({ retryable: false, needsReconnect: true });
  });

  it('retries when Google itself is unwell', async () => {
    await expect(
      refreshAccessToken({
        clientId: 'id',
        clientSecret: 'secret',
        refreshToken: 'r',
        fetch: fakeFetch({ status: 503, body: 'unavailable' }),
      }),
    ).rejects.toMatchObject({ retryable: true });
  });

  it('refuses a token response of the wrong shape rather than passing it on', async () => {
    await expect(
      refreshAccessToken({
        clientId: 'id',
        clientSecret: 'secret',
        refreshToken: 'r',
        fetch: fakeFetch({ status: 200, body: JSON.stringify({ access_token: '' }) }),
      }),
    ).rejects.toBeInstanceOf(EmailSendError);
  });
});
