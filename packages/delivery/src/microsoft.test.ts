import { describe, expect, it } from 'vitest';
import type { FetchLike } from './gmail.js';
import {
  MICROSOFT_REQUESTED_SCOPES,
  MICROSOFT_SEND_SCOPE,
  buildMicrosoftConsentUrl,
  createMicrosoftSender,
  exchangeMicrosoftCode,
  normaliseMicrosoftScope,
  refreshMicrosoftToken,
} from './microsoft.js';
import { EmailSendError } from './sender.js';

/**
 * Microsoft Graph, against a fake: no test here reaches Microsoft (CLAUDE.md
 * test rules). What is pinned is what we ask for, what we accept back, and
 * what goes on the wire.
 */

function idToken(claims: Record<string, unknown>): string {
  return ['e30', Buffer.from(JSON.stringify(claims)).toString('base64url'), 'sig'].join('.');
}

function fakeFetch(status: number, body: unknown, seen: { url?: string; init?: RequestInit }[] = []): FetchLike {
  return async (url, init) => {
    seen.push({ url, init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
}

const exchange = {
  tenant: 'common',
  clientId: 'client',
  clientSecret: 'secret',
  redirectUri: 'https://mevzudar.test/auth/microsoft/callback',
  code: 'code',
  codeVerifier: 'verifier',
};

describe('the consent we ask for', () => {
  it('asks to send and to know which address, nothing else, with PKCE', () => {
    const url = new URL(
      buildMicrosoftConsentUrl({ ...exchange, state: 'st', codeChallenge: 'ch', loginHint: 'avukat@buro.test' }),
    );
    expect(url.origin + url.pathname).toBe('https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
    expect(url.searchParams.get('scope')?.split(' ')).toEqual([...MICROSOFT_REQUESTED_SCOPES]);
    expect(url.searchParams.get('scope')).not.toMatch(/Mail\.Read|ReadWrite/);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')).toBe('st');
  });

  it('refuses a tenant that is not one, rather than splicing it into a URL', () => {
    expect(() => buildMicrosoftConsentUrl({ ...exchange, tenant: 'evil.test/x?', state: 's', codeChallenge: 'c' })).toThrow();
  });

  it('stores Graph scopes in their full form, however they come back', () => {
    expect(normaliseMicrosoftScope('Mail.Send')).toBe(MICROSOFT_SEND_SCOPE);
    expect(normaliseMicrosoftScope(MICROSOFT_SEND_SCOPE)).toBe(MICROSOFT_SEND_SCOPE);
    expect(normaliseMicrosoftScope('openid')).toBe('openid');
  });
});

describe('the code exchange', () => {
  it('keeps the grant, the address and the scopes', async () => {
    const result = await exchangeMicrosoftCode({
      ...exchange,
      fetch: fakeFetch(200, {
        access_token: 'at',
        refresh_token: 'rt',
        expires_in: 3600,
        scope: 'Mail.Send openid email profile User.Read',
        id_token: idToken({ preferred_username: 'Avukat@Buro.Test' }),
      }),
    });
    expect(result.refreshToken).toBe('rt');
    expect(result.emailAddress).toBe('avukat@buro.test');
    expect(result.grantedScopes).toContain(MICROSOFT_SEND_SCOPE);
  });

  it('refuses a grant that can read mail', async () => {
    await expect(
      exchangeMicrosoftCode({
        ...exchange,
        fetch: fakeFetch(200, {
          access_token: 'at', refresh_token: 'rt', expires_in: 3600,
          scope: 'Mail.Send Mail.Read openid email',
          id_token: idToken({ email: 'avukat@buro.test' }),
        }),
      }),
    ).rejects.toThrow(/did not ask for: https:\/\/graph.microsoft.com\/Mail.Read/);
  });

  it('refuses a grant without Mail.Send, and one without a refresh token', async () => {
    await expect(
      exchangeMicrosoftCode({
        ...exchange,
        fetch: fakeFetch(200, { access_token: 'at', refresh_token: 'rt', expires_in: 3600, scope: 'openid email', id_token: idToken({ email: 'a@b.test' }) }),
      }),
    ).rejects.toThrow(/Mail.Send/);
    await expect(
      exchangeMicrosoftCode({
        ...exchange,
        fetch: fakeFetch(200, { access_token: 'at', expires_in: 3600, scope: 'Mail.Send', id_token: idToken({ email: 'a@b.test' }) }),
      }),
    ).rejects.toThrow(/no refresh token/);
  });
});

describe('refreshing', () => {
  it('hands back the rotated refresh token so it can be stored', async () => {
    const token = await refreshMicrosoftToken({
      ...exchange,
      refreshToken: 'old',
      fetch: fakeFetch(200, { access_token: 'at', refresh_token: 'new', expires_in: 3600, scope: 'Mail.Send' }),
    });
    expect(token.rotatedRefreshToken).toBe('new');
    expect(token.scopes).toEqual([MICROSOFT_SEND_SCOPE]);
  });

  it('says a revoked grant needs a person, not a retry', async () => {
    const error = await refreshMicrosoftToken({
      ...exchange,
      refreshToken: 'old',
      fetch: fakeFetch(400, '{"error":"invalid_grant"}'),
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmailSendError);
    expect((error as EmailSendError).retryable).toBe(false);
    expect((error as EmailSendError).needsReconnect).toBe(true);
  });
});

describe('sending', () => {
  const email = {
    from: { address: 'avukat@buro.test' },
    to: { address: 'muvekkil@sirket.test' },
    subject: 'Yönetmelik değişikliği',
    textBody: 'Metin',
    htmlBody: '<p>Metin</p>',
    unsubscribeUrl: 'https://buro.test/abonelik/tok',
  };

  it('sends MIME we built, one-click unsubscribe included, and keeps our Message-ID as evidence', async () => {
    const seen: { url?: string; init?: RequestInit }[] = [];
    const sender = createMicrosoftSender({ accessToken: 'at', fetch: fakeFetch(202, '', seen), messageIdSeed: 'seed-1' });
    const result = await sender.send(email);

    expect(seen[0]?.url).toBe('https://graph.microsoft.com/v1.0/me/sendMail');
    const mime = Buffer.from(String(seen[0]?.init?.body), 'base64').toString('utf8');
    expect(mime).toContain('List-Unsubscribe: <https://buro.test/abonelik/tok>');
    expect(mime).toContain('List-Unsubscribe-Post: List-Unsubscribe=One-Click');
    expect(mime).toContain('Message-ID: <seed-1@buro.test>');
    expect(result.providerMessageId).toBe('<seed-1@buro.test>');
  });

  it('says plainly when Exchange refuses the From address, without asking for a useless reconnect', async () => {
    const error = await createMicrosoftSender({
      accessToken: 'at',
      fetch: fakeFetch(403, '{"error":{"code":"ErrorSendAsDenied","message":"..."}}'),
    }).send(email).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmailSendError);
    expect((error as EmailSendError).message).toContain('ErrorSendAsDenied');
    expect((error as EmailSendError).needsReconnect).toBe(false);
    expect((error as EmailSendError).retryable).toBe(false);
  });

  it('retries throttling and asks for a reconnect when the grant is refused', async () => {
    const throttled = await createMicrosoftSender({ accessToken: 'at', fetch: fakeFetch(429, 'busy') }).send(email).catch((e: unknown) => e);
    expect((throttled as EmailSendError).retryable).toBe(true);
    const refused = await createMicrosoftSender({ accessToken: 'at', fetch: fakeFetch(403, 'denied') }).send(email).catch((e: unknown) => e);
    expect((refused as EmailSendError).needsReconnect).toBe(true);
    expect((refused as EmailSendError).retryable).toBe(false);
  });
});
