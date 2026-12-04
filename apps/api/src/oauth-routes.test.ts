import { randomBytes } from 'node:crypto';
import { SignJWT } from 'jose';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { createSupabaseAuthProvider, openToken, type AuthProvider } from '@mr/core';
import type { Database } from '@mr/db';
import { sha256 } from '@mr/delivery';
import {
  authErrorResponse,
  completeGoogleFlow,
  completeMicrosoftFlow,
  disconnectMailbox,
  startGoogleFlow,
  startMicrosoftFlow,
  type MicrosoftOAuthDeps,
  type OAuthDeps,
} from './oauth-routes.js';

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    resolveMembership: vi.fn(),
    beginOAuthFlow: vi.fn(),
    consumeOAuthState: vi.fn(),
    connectMailbox: vi.fn(),
    revokeMailbox: vi.fn(),
  };
});

vi.mock('@mr/delivery', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, exchangeCode: vi.fn(), exchangeMicrosoftCode: vi.fn() };
});

type Mock = ReturnType<typeof vi.fn>;

/**
 * The mocked halves of @mr/db and @mr/delivery, named rather than indexed so the
 * compiler knows each one exists. An index signature would make every call site
 * `possibly undefined`, and a `?.` on a stub silently passes a test that never ran.
 */
async function stubs(): Promise<{
  db: {
    resolveMembership: Mock;
    beginOAuthFlow: Mock;
    consumeOAuthState: Mock;
    connectMailbox: Mock;
    revokeMailbox: Mock;
  };
  delivery: { exchangeCode: Mock; exchangeMicrosoftCode: Mock };
}> {
  const db = (await import('@mr/db')) as unknown as {
    resolveMembership: Mock;
    beginOAuthFlow: Mock;
    consumeOAuthState: Mock;
    connectMailbox: Mock;
    revokeMailbox: Mock;
  };
  const delivery = (await import('@mr/delivery')) as unknown as {
    exchangeCode: Mock;
    exchangeMicrosoftCode: Mock;
  };
  return { db, delivery };
}

const secret = 'a-long-enough-supabase-secret-for-these-tests';
const auth: AuthProvider = createSupabaseAuthProvider({ jwtSecret: secret });
const encryptionKey = randomBytes(32);

const ORG_A = '11111111-1111-1111-1111-111111111111';
const ORG_B = '22222222-2222-2222-2222-222222222222';

function deps(over: Partial<OAuthDeps> = {}): OAuthDeps {
  return {
    db: {} as Database,
    auth,
    clientId: 'client',
    clientSecret: 'secret',
    redirectUri: 'https://api.example/auth/google/callback',
    appUrl: 'https://app.example',
    encryptionKey,
    ...over,
  };
}

async function bearer(subject = 'auth-subject-owner'): Promise<string> {
  const token = await new SignJWT({ email: 'sahip@buro.av.tr' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(subject)
    .setAudience('authenticated')
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(secret));
  return `Bearer ${token}`;
}

const owner = { userId: 'u1', orgId: ORG_A, role: 'owner' as const, email: 'sahip@buro.av.tr', planKey: 'buro', subscriptionStatus: 'active', periodEnd: null, subscriptionLive: true };

beforeEach(() => vi.clearAllMocks());

describe('starting a flow', () => {
  it('gives an owner a consent URL and records the state as a hash', async () => {
    const { db } = await stubs();
    db.resolveMembership.mockResolvedValue(owner);
    db.beginOAuthFlow.mockResolvedValue('flow-1');

    const response = await startGoogleFlow(deps(), await bearer());
    const { consentUrl } = JSON.parse(response.body) as { consentUrl: string };
    const state = new URL(consentUrl).searchParams.get('state') ?? '';

    expect(response.status).toBe(200);
    expect(state.length).toBeGreaterThanOrEqual(43);

    const recorded = db.beginOAuthFlow.mock.calls[0]?.[1] as { stateHash: string; orgId: string };
    // The state lives in a URL, in browser history and in Google's logs. Only its
    // hash is kept, so a read-only leak of the table cannot finish a handshake.
    expect(recorded.stateHash).toBe(sha256(state));
    expect(recorded.stateHash).not.toBe(state);
    // The firm comes from the database, never from the token.
    expect(recorded.orgId).toBe(ORG_A);
  });

  it('refuses an unauthenticated caller', async () => {
    await expect(startGoogleFlow(deps(), undefined)).rejects.toMatchObject({
      code: 'UNAUTHENTICATED',
    });
  });

  it('refuses a forged token', async () => {
    const forged = await new SignJWT({ email: 'x@y.com' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('s')
      .setAudience('authenticated')
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode('the-wrong-secret-entirely'));

    await expect(startGoogleFlow(deps(), `Bearer ${forged}`)).rejects.toMatchObject({
      code: 'UNAUTHENTICATED',
    });
  });

  it('refuses a valid token belonging to nobody in any firm', async () => {
    const { db } = await stubs();
    db.resolveMembership.mockResolvedValue(null);
    await expect(startGoogleFlow(deps(), await bearer())).rejects.toMatchObject({
      code: 'UNAUTHENTICATED',
    });
  });

  /**
   * Connecting a mailbox grants standing authority to send as the firm. Every
   * lawyer in a busy office holding that is one phishing email away from a
   * problem, so it is the owner's decision alone.
   */
  it.each(['lawyer', 'assistant'])('refuses the %s role', async (role) => {
    const { db } = await stubs();
    db.resolveMembership.mockResolvedValue({ ...owner, role });

    await expect(startGoogleFlow(deps(), await bearer())).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(db.beginOAuthFlow).not.toHaveBeenCalled();
  });
});

describe('the callback', () => {
  const grant = {
    refreshToken: '1//the-refresh-token',
    accessToken: 'access',
    grantedScopes: ['https://www.googleapis.com/auth/gmail.send'],
    emailAddress: 'sahip@buro.av.tr',
  };

  it('stores the grant against the firm that began the flow', async () => {
    const { db, delivery } = await stubs();
    db.consumeOAuthState.mockResolvedValue({
      orgId: ORG_A,
      userId: 'u1',
      provider: 'gmail',
      pkceVerifier: 'verifier',
    });
    delivery.exchangeCode.mockResolvedValue(grant);
    db.connectMailbox.mockResolvedValue({ emailAccountId: 'acct-1', replaced: false });

    const response = await completeGoogleFlow(deps(), { code: 'c', state: 'the-state' });

    expect(response.status).toBe(302);
    expect(response.headers?.Location).toContain('durum=baglandi');
    // The org is the one the state carried, not anything in the request.
    expect(db.connectMailbox.mock.calls[0]?.[1]).toBe(ORG_A);
    // PKCE verifier comes from the stored flow, so an intercepted code is useless.
    expect(delivery.exchangeCode.mock.calls[0]?.[0]).toMatchObject({ codeVerifier: 'verifier' });
  });

  it('seals the refresh token so it only opens for that firm', async () => {
    const { db, delivery } = await stubs();
    db.consumeOAuthState.mockResolvedValue({
      orgId: ORG_A,
      userId: 'u1',
      provider: 'gmail',
      pkceVerifier: 'v',
    });
    delivery.exchangeCode.mockResolvedValue(grant);
    db.connectMailbox.mockResolvedValue({ emailAccountId: 'acct-1', replaced: false });

    await completeGoogleFlow(deps(), { code: 'c', state: 's' });

    const stored = db.connectMailbox.mock.calls[0]?.[2] as { refreshTokenCiphertext: string };
    expect(stored.refreshTokenCiphertext).not.toContain('the-refresh-token');
    expect(openToken(stored.refreshTokenCiphertext, encryptionKey, { aad: ORG_A })).toBe(
      grant.refreshToken,
    );
    // Lifted into another firm's row, it does not open.
    expect(() => openToken(stored.refreshTokenCiphertext, encryptionKey, { aad: ORG_B })).toThrow();
  });

  /**
   * The attack this endpoint exists to withstand. The callback has no session -
   * Google redirects a browser to it - so a state that could be guessed, reused
   * or made up would let anyone attach their own Google account as any firm's
   * sending identity, and every client email from then on would leave through
   * them.
   */
  it('stores nothing when the state cannot be redeemed', async () => {
    const { db, delivery } = await stubs();
    db.consumeOAuthState.mockResolvedValue(null);

    const response = await completeGoogleFlow(deps(), { code: 'c', state: 'made-up' });

    expect(response.headers?.Location).toContain('durum=hata');
    expect(delivery.exchangeCode).not.toHaveBeenCalled();
    expect(db.connectMailbox).not.toHaveBeenCalled();
  });

  it('redeems a state exactly once, so a replayed callback does nothing', async () => {
    const { db, delivery } = await stubs();
    // Single use is enforced in SQL; the second call is what the database returns
    // for a state already spent.
    db.consumeOAuthState
      .mockResolvedValueOnce({ orgId: ORG_A, userId: 'u1', provider: 'gmail', pkceVerifier: 'v' })
      .mockResolvedValueOnce(null);
    delivery.exchangeCode.mockResolvedValue(grant);
    db.connectMailbox.mockResolvedValue({ emailAccountId: 'acct-1', replaced: false });

    await completeGoogleFlow(deps(), { code: 'c', state: 's' });
    const replay = await completeGoogleFlow(deps(), { code: 'c', state: 's' });

    expect(replay.headers?.Location).toContain('durum=hata');
    expect(db.connectMailbox).toHaveBeenCalledTimes(1);
  });

  it('does not touch the state when the callback carries no code', async () => {
    const { db } = await stubs();
    const response = await completeGoogleFlow(deps(), { state: 's' });
    expect(response.headers?.Location).toContain('durum=hata');
    expect(db.consumeOAuthState).not.toHaveBeenCalled();
  });

  it('handles the user declining consent', async () => {
    const { db } = await stubs();
    const response = await completeGoogleFlow(deps(), { error: 'access_denied', state: 's' });
    expect(response.headers?.Location).toContain('durum=hata');
    expect(db.consumeOAuthState).not.toHaveBeenCalled();
  });

  it('stores nothing when the exchange fails, and leaves no reusable state', async () => {
    const { db, delivery } = await stubs();
    db.consumeOAuthState.mockResolvedValue({
      orgId: ORG_A,
      userId: 'u1',
      provider: 'gmail',
      pkceVerifier: 'v',
    });
    delivery.exchangeCode.mockRejectedValue(new Error('scope not granted'));

    const response = await completeGoogleFlow(deps(), { code: 'c', state: 's' });

    expect(response.headers?.Location).toContain('durum=hata');
    expect(db.connectMailbox).not.toHaveBeenCalled();
    // The state was spent before the exchange, and stays spent.
    expect(db.consumeOAuthState).toHaveBeenCalledTimes(1);
  });

  /**
   * Unknown, expired, replayed, declined, refused by Google - one answer. A
   * different page per cause tells whoever is probing which guess was closest,
   * and no honest user can act on the difference anyway.
   */
  it('answers every failure identically', async () => {
    const { db, delivery } = await stubs();
    const answers = new Set<string>();

    db.consumeOAuthState.mockResolvedValue(null);
    answers.add((await completeGoogleFlow(deps(), { code: 'c', state: 'x' })).headers?.Location ?? '');
    answers.add((await completeGoogleFlow(deps(), { error: 'access_denied' })).headers?.Location ?? '');
    answers.add((await completeGoogleFlow(deps(), {})).headers?.Location ?? '');

    db.consumeOAuthState.mockResolvedValue({
      orgId: ORG_A,
      userId: 'u1',
      provider: 'gmail',
      pkceVerifier: 'v',
    });
    delivery.exchangeCode.mockRejectedValue(new Error('anything'));
    answers.add((await completeGoogleFlow(deps(), { code: 'c', state: 'y' })).headers?.Location ?? '');

    expect(answers.size).toBe(1);
  });

  it('never writes the token or the address into the log', async () => {
    const { db, delivery } = await stubs();
    const events: Record<string, unknown>[] = [];
    db.consumeOAuthState.mockResolvedValue({
      orgId: ORG_A,
      userId: 'u1',
      provider: 'gmail',
      pkceVerifier: 'v',
    });
    delivery.exchangeCode.mockResolvedValue(grant);
    db.connectMailbox.mockResolvedValue({ emailAccountId: 'acct-1', replaced: false });

    await completeGoogleFlow(deps({ log: (e) => events.push(e) }), { code: 'c', state: 's' });

    const written = JSON.stringify(events);
    expect(written).not.toContain('the-refresh-token');
    expect(written).not.toContain('sahip@buro.av.tr');
  });
});

/**
 * Outlook and Microsoft 365: the same contract, and one more thing to hold -
 * a state is redeemable only at the callback of the provider it was minted for.
 */
describe('the Microsoft flow', () => {
  const msDeps = (): MicrosoftOAuthDeps => ({
    ...deps({ redirectUri: 'https://api.example/auth/microsoft/callback' }),
    tenant: 'common',
  });
  const grant = {
    refreshToken: 'M.R3_BAY.the-refresh-token',
    accessToken: 'access',
    grantedScopes: ['https://graph.microsoft.com/Mail.Send', 'openid', 'email'],
    emailAddress: 'sahip@buro.av.tr',
  };

  it('gives an owner a Microsoft consent URL that asks to send and nothing else', async () => {
    const { db } = await stubs();
    db.resolveMembership.mockResolvedValue(owner);
    db.beginOAuthFlow.mockResolvedValue('flow-1');

    const response = await startMicrosoftFlow(msDeps(), await bearer());
    const { consentUrl } = JSON.parse(response.body) as { consentUrl: string };
    const url = new URL(consentUrl);

    expect(url.hostname).toBe('login.microsoftonline.com');
    expect(url.searchParams.get('scope')).toContain('Mail.Send');
    expect(url.searchParams.get('scope')).not.toMatch(/Mail\.Read/);
    expect(db.beginOAuthFlow.mock.calls[0]?.[1]).toMatchObject({ provider: 'microsoft', orgId: ORG_A });
  });

  it('refuses a lawyer, as Google’s does', async () => {
    const { db } = await stubs();
    db.resolveMembership.mockResolvedValue({ ...owner, role: 'lawyer' });
    await expect(startMicrosoftFlow(msDeps(), await bearer())).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('stores a Microsoft grant, sealed, against the firm that began the flow', async () => {
    const { db, delivery } = await stubs();
    db.consumeOAuthState.mockResolvedValue({ orgId: ORG_A, userId: 'u1', provider: 'microsoft', pkceVerifier: 'v' });
    delivery.exchangeMicrosoftCode.mockResolvedValue(grant);
    db.connectMailbox.mockResolvedValue({ emailAccountId: 'acct-1', replaced: true });

    const response = await completeMicrosoftFlow(msDeps(), { code: 'c', state: 's' });

    expect(response.headers?.Location).toContain('durum=baglandi');
    const stored = db.connectMailbox.mock.calls[0]?.[2] as { provider: string; refreshTokenCiphertext: string };
    expect(stored.provider).toBe('microsoft');
    expect(openToken(stored.refreshTokenCiphertext, encryptionKey, { aad: ORG_A })).toBe(grant.refreshToken);
    expect(delivery.exchangeCode).not.toHaveBeenCalled();
  });

  /**
   * A state minted when a firm started connecting Gmail, arriving at the
   * Microsoft callback, is spent and refused: honouring it would exchange a
   * code at a token endpoint the flow never began with.
   */
  it('refuses a state minted for the other provider, in both directions', async () => {
    const { db, delivery } = await stubs();
    db.consumeOAuthState.mockResolvedValue({ orgId: ORG_A, userId: 'u1', provider: 'gmail', pkceVerifier: 'v' });
    const atMicrosoft = await completeMicrosoftFlow(msDeps(), { code: 'c', state: 's' });
    expect(atMicrosoft.headers?.Location).toContain('durum=hata');

    db.consumeOAuthState.mockResolvedValue({ orgId: ORG_A, userId: 'u1', provider: 'microsoft', pkceVerifier: 'v' });
    const atGoogle = await completeGoogleFlow(deps(), { code: 'c', state: 's' });
    expect(atGoogle.headers?.Location).toContain('durum=hata');

    expect(delivery.exchangeCode).not.toHaveBeenCalled();
    expect(delivery.exchangeMicrosoftCode).not.toHaveBeenCalled();
    expect(db.connectMailbox).not.toHaveBeenCalled();
  });
});

describe('disconnecting', () => {
  it('lets an owner disconnect and says what we cannot do for them', async () => {
    const { db } = await stubs();
    db.resolveMembership.mockResolvedValue(owner);
    db.revokeMailbox.mockResolvedValue({ revoked: true });

    const response = await disconnectMailbox(deps(), await bearer());
    const body = JSON.parse(response.body) as { revoked: boolean; notTr: string };

    expect(body.revoked).toBe(true);
    // Revoking here stops us sending; it does not withdraw the grant at Google,
    // and pretending otherwise would leave a firm believing a switch was flipped
    // that was not.
    expect(body.notTr).toContain('myaccount.google.com');
    expect(body.notTr).toContain('microsoft.com');
  });

  it('refuses a lawyer', async () => {
    const { db } = await stubs();
    db.resolveMembership.mockResolvedValue({ ...owner, role: 'lawyer' });
    await expect(disconnectMailbox(deps(), await bearer())).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});

describe('error responses', () => {
  it('turns an auth failure into a bare 401', async () => {
    const { db } = await stubs();
    db.resolveMembership.mockResolvedValue(null);
    const thrown = await startGoogleFlow(deps(), await bearer()).catch((e: unknown) => e);

    const response = authErrorResponse(thrown);
    expect(response?.status).toBe(401);
    // No detail: which half of a guess was right is what a guesser wants.
    expect(response?.body).toBe(JSON.stringify({ error: 'Kimlik doğrulanamadı.' }));
  });

  it('passes an unrelated error through untouched', () => {
    expect(authErrorResponse(new Error('database on fire'))).toBeNull();
  });
});
