import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  REQUESTED_SCOPES,
  buildConsentUrl,
  createFlowSecrets,
  exchangeCode,
  sha256,
} from './oauth.js';
import type { FetchLike } from './gmail.js';

function idToken(email: string): string {
  const payload = Buffer.from(JSON.stringify({ email }), 'utf8').toString('base64url');
  return `header.${payload}.signature`;
}

function fakeFetch(
  reply: { status: number; body: unknown },
  calls: { url: string; init: RequestInit }[] = [],
): FetchLike {
  return async (url, init) => {
    calls.push({ url, init });
    return new Response(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body), {
      status: reply.status,
    });
  };
}

const goodExchange = {
  access_token: 'access',
  refresh_token: '1//refresh',
  expires_in: 3600,
  scope: REQUESTED_SCOPES.join(' '),
  id_token: idToken('avukat@buro.av.tr'),
};

function exchange(body: unknown, status = 200, calls: { url: string; init: RequestInit }[] = []) {
  return exchangeCode({
    clientId: 'id',
    clientSecret: 'secret',
    redirectUri: 'https://api.example/oauth/google/callback',
    code: 'auth-code',
    codeVerifier: 'verifier',
    fetch: fakeFetch({ status, body }, calls),
  });
}

describe('flow secrets', () => {
  it('stores a hash rather than the state itself', () => {
    const secrets = createFlowSecrets();
    // The state travels in a URL, through browser history and Google's logs.
    // Storing it verbatim would make a read-only leak of the table enough to
    // finish somebody else's handshake.
    expect(secrets.stateHash).toBe(sha256(secrets.state));
    expect(secrets.stateHash).not.toBe(secrets.state);
    expect(secrets.stateHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('produces a different state every time', () => {
    expect(createFlowSecrets().state).not.toBe(createFlowSecrets().state);
  });

  it('derives the PKCE challenge as S256 of the verifier', () => {
    const { codeVerifier, codeChallenge } = createFlowSecrets();
    expect(codeChallenge).toBe(createHash('sha256').update(codeVerifier, 'ascii').digest('base64url'));
  });

  it('uses enough entropy that a state cannot be guessed', () => {
    // 32 raw bytes; base64url of those is 43 characters.
    expect(createFlowSecrets().state.length).toBeGreaterThanOrEqual(43);
  });
});

describe('the consent URL', () => {
  const url = new URL(
    buildConsentUrl({
      clientId: 'client-1',
      redirectUri: 'https://api.example/oauth/google/callback',
      state: 'the-state',
      codeChallenge: 'the-challenge',
    }),
  );

  it('asks for send and nothing else (red line #7)', () => {
    const scopes = (url.searchParams.get('scope') ?? '').split(' ');
    expect(scopes).toContain('https://www.googleapis.com/auth/gmail.send');
    for (const forbidden of ['gmail.readonly', 'gmail.modify', 'gmail.compose', 'https://mail.google.com/']) {
      expect(url.searchParams.get('scope')).not.toContain(forbidden);
    }
  });

  /**
   * Google returns a refresh token only on a first consent unless the prompt is
   * forced. Without this a reconnecting firm gets an access token that expires
   * in an hour and a mailbox that quietly stops sending.
   */
  it('forces the consent prompt, so a refresh token actually comes back', () => {
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('prompt')).toBe('consent');
  });

  it('carries the state and the PKCE challenge', () => {
    expect(url.searchParams.get('state')).toBe('the-state');
    expect(url.searchParams.get('code_challenge')).toBe('the-challenge');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  });

  it('does not quietly inherit scopes from an earlier grant', () => {
    expect(url.searchParams.get('include_granted_scopes')).toBe('false');
  });
});

describe('the code exchange', () => {
  it('returns the refresh token, the scopes and the connected address', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const result = await exchange(goodExchange, 200, calls);

    expect(result.refreshToken).toBe('1//refresh');
    expect(result.emailAddress).toBe('avukat@buro.av.tr');
    expect(String(calls[0]?.init.body)).toContain('code_verifier=verifier');
  });

  /**
   * Without a refresh token the connection works for an hour and then stops, and
   * the firm finds out when a client does not receive something. Refusing the
   * connection outright is the kinder failure.
   */
  it('refuses a grant that came back without a refresh token', async () => {
    const { refresh_token: _omitted, ...withoutRefresh } = goodExchange;
    await expect(exchange(withoutRefresh)).rejects.toThrow(/no refresh token/i);
  });

  it('refuses a grant missing the send scope', async () => {
    await expect(
      exchange({ ...goodExchange, scope: 'https://www.googleapis.com/auth/userinfo.email' }),
    ).rejects.toThrow(/did not grant/i);
  });

  /**
   * A grant wider than we asked for means the request that reached Google was
   * not the one this code built - a worse signal than a narrower one.
   */
  it('refuses a grant wider than we asked for', async () => {
    await expect(
      exchange({
        ...goodExchange,
        scope: `${REQUESTED_SCOPES.join(' ')} https://www.googleapis.com/auth/gmail.readonly`,
      }),
    ).rejects.toThrow(/did not ask for/i);
  });

  it('refuses a response it cannot parse', async () => {
    await expect(exchange({ unexpected: true })).rejects.toThrow();
  });

  it('refuses when the address that consented cannot be read', async () => {
    const { id_token: _omitted, ...withoutId } = goodExchange;
    await expect(exchange(withoutId)).rejects.toThrow(/which address/i);
  });

  /**
   * The error body from Google can echo the authorization code. It is one-time
   * and has just failed, but a log is the wrong home for it regardless.
   */
  it('does not put the authorization code into the error it raises', async () => {
    const failure = await exchange('{"error":"invalid_grant","code":"auth-code"}', 400).catch(
      (e: unknown) => (e instanceof Error ? e.message : String(e)),
    );
    expect(failure).not.toContain('auth-code');
  });
});
