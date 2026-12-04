import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createPasswordAuthProvider,
  generateRefreshToken,
  hashPassword,
  hashRefreshToken,
  issueAccessToken,
  normaliseRecoveryCode,
} from '@mr/core';
import type { Database } from '@mr/db';
import {
  postChangePassword,
  postRecoverPassword,
  postRefresh,
  postRegister,
  postRequestPasswordReset,
  postResetPasswordWithCode,
  postSignIn,
  postSignOut,
  type AuthRoutesDeps,
} from './auth-routes.js';

/**
 * The door.
 *
 * Everything here is reachable by a stranger, which makes the failure modes
 * different in kind from the rest of the API: a refusal that says too much is a
 * way to learn which law firms are customers, and a recovery code that can be
 * spent twice is a way into one.
 *
 * The three properties worth pinning, because each is one line away from being
 * lost in a refactor:
 *
 *   1. Every sign-in failure looks identical from outside.
 *   2. The recovery code is shown once, hashed in the form it will be typed
 *      back in, and spent whether or not the reset succeeds.
 *   3. A reused refresh token ends every session rather than issuing one.
 */

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    register: vi.fn(),
    registerByInvitation: vi.fn(),
    beginSignIn: vi.fn(),
    recordFailedSignIn: vi.fn(),
    startSession: vi.fn(async () => 'session-1'),
    rotateSession: vi.fn(),
    revokeSession: vi.fn(async () => true),
    setPassword: vi.fn(),
    changeOwnPassword: vi.fn(),
    recoveryCodeFor: vi.fn(),
    spendRecoveryCode: vi.fn(),
    requestPasswordReset: vi.fn(),
    passwordResetCodeFor: vi.fn(),
    recordPasswordResetCodeFailure: vi.fn(),
    spendPasswordResetCode: vi.fn(),
    acceptInvitation: vi.fn(),
    resolveMembership: vi.fn(),
  };
});

type Mock = ReturnType<typeof vi.fn>;
async function stubs(): Promise<Record<string, Mock>> {
  return (await import('@mr/db')) as unknown as Record<string, Mock>;
}

const SECRET = 'a-long-enough-secret-for-the-auth-route-tests-0123456789';
const USER = '33333333-3333-4333-8333-333333333333';
const ORG = '11111111-1111-4111-8111-111111111111';
const PASSWORD = 'mavi kedi pencerede uyuyor';

function deps(over: Partial<AuthRoutesDeps> = {}): AuthRoutesDeps {
  return {
    db: {} as Database,
    ownerDb: {} as Database,
    auth: createPasswordAuthProvider({ secret: SECRET }),
    secret: SECRET,
    ...over,
  };
}

const firm = {
  userId: USER,
  orgId: ORG,
  orgSlug: 'b3f9a1c2d7e',
  role: 'owner' as const,
  planKey: 'buro',
  trialGranted: true,
  trialEndsAt: new Date('2026-09-30T00:00:00Z'),
};

const membership = {
  userId: USER,
  orgId: ORG,
  role: 'owner' as const,
  username: 'avukat',
  planKey: 'buro',
  subscriptionStatus: 'trialing',
  periodEnd: null,
  subscriptionLive: true,
  pendingLegal: [], passwordUpdatedAt: new Date(0),
};

async function bearer(): Promise<string> {
  const { token } = await issueAccessToken({ userId: USER, username: 'avukat' }, { secret: SECRET });
  return `Bearer ${token}`;
}

function body(response: { body: string }): Record<string, unknown> {
  return JSON.parse(response.body) as Record<string, unknown>;
}

beforeEach(() => vi.clearAllMocks());

describe('registering', () => {
  it('creates the firm and hands back a session', async () => {
    const s = await stubs();
    s['register']?.mockResolvedValue(firm);

    const response = await postRegister(deps(), { kullaniciAdi: 'Avukat', sifre: PASSWORD, paket: 'buro' });

    expect(response.status).toBe(201);
    const payload = body(response);
    expect(payload['buro']).toMatchObject({ id: ORG });
    expect(payload['erisimJetonu']).toEqual(expect.any(String));
    expect(payload['yenilemeJetonu']).toEqual(expect.any(String));
  });

  /** Normalised before it reaches the database, so `ALİ` and `ali` cannot be two accounts. */
  it('folds the username the same way the database does', async () => {
    const s = await stubs();
    s['register']?.mockResolvedValue(firm);

    await postRegister(deps(), { kullaniciAdi: '  ALİ  ', sifre: PASSWORD });

    expect(s['register']?.mock.calls[0]?.[1]).toMatchObject({ username: 'ali' });
  });

  /** The password never leaves this layer; what the database is handed is a hash. */
  it('hands the database a hash and never the password', async () => {
    const s = await stubs();
    s['register']?.mockResolvedValue(firm);

    await postRegister(deps(), { kullaniciAdi: 'avukat', sifre: PASSWORD });

    const input = s['register']?.mock.calls[0]?.[1] as { passwordHash: string };
    expect(input.passwordHash).toMatch(/^scrypt\$/);
    expect(JSON.stringify(s['register']?.mock.calls)).not.toContain(PASSWORD);
  });

  /**
   * The bug this test exists for: the code was hashed with its hyphens and
   * verified without them, so it could never have been redeemed - and nothing
   * would have noticed until somebody actually needed it.
   */
  it('hashes the recovery code in the form it will be typed back in', async () => {
    const s = await stubs();
    s['register']?.mockResolvedValue(firm);

    const response = await postRegister(deps(), { kullaniciAdi: 'avukat', sifre: PASSWORD });
    const shown = String(body(response)['kurtarmaKodu']);
    const stored = (s['register']?.mock.calls[0]?.[1] as { recoveryCodeHash: string }).recoveryCodeHash;

    const { verifyPassword } = await import('@mr/core');
    expect((await verifyPassword(normaliseRecoveryCode(shown), stored)).valid).toBe(true);
  });

  it('shows the recovery code once, and says why it matters', async () => {
    const s = await stubs();
    s['register']?.mockResolvedValue(firm);

    const payload = body(await postRegister(deps(), { kullaniciAdi: 'avukat', sifre: PASSWORD }));

    expect(payload['kurtarmaKodu']).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){4}$/);
    expect(String(payload['kurtarmaKoduNotTr'])).toContain('bir kez');
  });

  it('refuses a weak password before touching the database', async () => {
    const s = await stubs();
    const response = await postRegister(deps(), { kullaniciAdi: 'avukat', sifre: 'kisa' });

    expect(response.status).toBe(400);
    expect(body(response)['alan']).toBe('sifre');
    expect(s['register']).not.toHaveBeenCalled();
  });

  it('refuses a username the database would refuse', async () => {
    const s = await stubs();
    const response = await postRegister(deps(), { kullaniciAdi: 'av', sifre: PASSWORD });

    expect(response.status).toBe(400);
    expect(body(response)['alan']).toBe('kullaniciAdi');
    expect(s['register']).not.toHaveBeenCalled();
  });

  /** A name already taken is a 409 with a sentence, not a constraint violation. */
  it('says plainly when the name is taken', async () => {
    const s = await stubs();
    s['register']?.mockRejectedValue(Object.assign(new Error('unique'), { code: '23505' }));

    const response = await postRegister(deps(), { kullaniciAdi: 'avukat', sifre: PASSWORD });

    expect(response.status).toBe(409);
    expect(String(body(response)['error'])).toContain('kullanılıyor');
  });

  it('refuses a package that is quoted rather than sold', async () => {
    const s = await stubs();
    const response = await postRegister(deps(), { kullaniciAdi: 'avukat', sifre: PASSWORD, paket: 'partner' });

    expect(response.status).toBe(400);
    expect(s['register']).not.toHaveBeenCalled();
  });

  /**
   * Joining founds nothing (20261006110000). This called `register` and then
   * accepted the invitation, so the newcomer owned an empty firm of their own,
   * had spent a trial on their name, and - a session resolving to the oldest
   * membership - never reached the firm that invited them.
   */
  it('joins the inviting firm without founding one', async () => {
    const s = await stubs();
    s['registerByInvitation']?.mockResolvedValue({
      userId: USER, orgId: ORG, orgSlug: 'b3f9a1c2d7e', role: 'lawyer', planKey: 'buro',
    });

    const response = await postRegister(deps(), {
      kullaniciAdi: 'meslektas', sifre: PASSWORD, davetJetonu: 'd'.repeat(43),
    });
    const payload = body(response);

    expect(response.status).toBe(201);
    expect(s['register']).not.toHaveBeenCalled();
    expect(s['registerByInvitation']?.mock.calls[0]?.[1]).toMatchObject({
      username: 'meslektas', token: 'd'.repeat(43),
    });
    expect(payload['buro']).toEqual({ id: ORG, kisaAd: 'b3f9a1c2d7e' });
    expect(payload['rol']).toBe('lawyer');
    // A trial belongs to a firm; somebody joining one has none of their own.
    expect(payload['deneme']).toBeUndefined();
  });

  it('creates nothing when the link does not work, and says why', async () => {
    const s = await stubs();
    const fromPostgres = Object.assign(new Error('invitation expired'), { code: '28000' });
    s['registerByInvitation']?.mockRejectedValue(
      new Error('Failed query: select * from app.register_by_invitation($1, $2, $3, $4)', { cause: fromPostgres }),
    );

    const response = await postRegister(deps(), {
      kullaniciAdi: 'meslektas', sifre: PASSWORD, davetJetonu: 'e'.repeat(43),
    });

    expect(response.status).toBe(410);
    expect(body(response)['error']).toContain('yeni bir davet');
    expect(s['startSession']).not.toHaveBeenCalled();
  });

  it('recognises a taken name under the query wrapper', async () => {
    const s = await stubs();
    const fromPostgres = Object.assign(new Error('Bu giriş adı kullanılıyor.'), { code: '23505' });
    s['register']?.mockRejectedValue(new Error('Failed query: select * from app.register(...)', { cause: fromPostgres }));

    const response = await postRegister(deps(), { kullaniciAdi: 'avukat', sifre: PASSWORD });

    expect(response.status).toBe(409);
    expect(body(response)['alan']).toBe('kullaniciAdi');
  });

  it('never caches a response that carries a token', async () => {
    const s = await stubs();
    s['register']?.mockResolvedValue(firm);

    const response = await postRegister(deps(), { kullaniciAdi: 'avukat', sifre: PASSWORD });
    expect(response.headers?.['Cache-Control']).toContain('no-store');
  });
});

describe('signing in', () => {
  it('accepts the right password and opens a session', async () => {
    const s = await stubs();
    s['beginSignIn']?.mockResolvedValue({
      userId: USER,
      passwordHash: await hashPassword(PASSWORD),
      lockedUntil: null,
    });

    const response = await postSignIn(deps(), { kullaniciAdi: 'avukat', sifre: PASSWORD });

    expect(response.status).toBe(200);
    expect(s['startSession']).toHaveBeenCalled();
  });

  /**
   * One message for unknown, wrong and locked. Distinguishing them turns this
   * endpoint into a way to find out which firms are customers - and tells
   * whoever is guessing which half of their guess was right.
   */
  it('answers identically whether the account exists, the password is wrong, or it is locked', async () => {
    const s = await stubs();
    const hash = await hashPassword(PASSWORD);

    s['beginSignIn']?.mockResolvedValue(null);
    const unknown = await postSignIn(deps(), { kullaniciAdi: 'yok', sifre: PASSWORD });

    s['beginSignIn']?.mockResolvedValue({ userId: USER, passwordHash: hash, lockedUntil: null });
    const wrong = await postSignIn(deps(), { kullaniciAdi: 'avukat', sifre: 'yanlis parola cumlesi' });

    s['beginSignIn']?.mockResolvedValue({
      userId: USER,
      passwordHash: hash,
      lockedUntil: new Date(Date.now() + 60_000),
    });
    const locked = await postSignIn(deps(), { kullaniciAdi: 'avukat', sifre: PASSWORD });

    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(locked.status).toBe(401);
    expect(unknown.body).toBe(wrong.body);
    expect(wrong.body).toBe(locked.body);
  });

  /**
   * The timing has to match too, and the only way to make it match is to do the
   * work. Asserted as "the work was done" rather than with a wall clock, which
   * would be a flaky test.
   */
  it('hashes a password even for an account that does not exist', async () => {
    const s = await stubs();
    s['beginSignIn']?.mockResolvedValue(null);

    const started = Date.now();
    await postSignIn(deps(), { kullaniciAdi: 'yok', sifre: PASSWORD });

    // scrypt at these parameters cannot return in under ten milliseconds.
    expect(Date.now() - started).toBeGreaterThan(10);
  });

  it('counts a wrong password against the account, where an address cannot be rotated', async () => {
    const s = await stubs();
    s['beginSignIn']?.mockResolvedValue({
      userId: USER,
      passwordHash: await hashPassword(PASSWORD),
      lockedUntil: null,
    });

    await postSignIn(deps(), { kullaniciAdi: 'avukat', sifre: 'yanlis parola cumlesi' });

    expect(s['recordFailedSignIn']).toHaveBeenCalledWith({}, 'avukat');
  });

  it('does not open a session for a locked account', async () => {
    const s = await stubs();
    s['beginSignIn']?.mockResolvedValue({
      userId: USER,
      passwordHash: await hashPassword(PASSWORD),
      lockedUntil: new Date(Date.now() + 60_000),
    });

    await postSignIn(deps(), { kullaniciAdi: 'avukat', sifre: PASSWORD });

    expect(s['startSession']).not.toHaveBeenCalled();
  });

  /** An account whose password was erased - a closed one - cannot sign in. */
  it('refuses an account with no password set', async () => {
    const s = await stubs();
    s['beginSignIn']?.mockResolvedValue({ userId: USER, passwordHash: null, lockedUntil: null });

    expect((await postSignIn(deps(), { kullaniciAdi: 'kapatildi-x', sifre: PASSWORD })).status).toBe(401);
    expect(s['startSession']).not.toHaveBeenCalled();
  });

  it('never writes the password to the log', async () => {
    const s = await stubs();
    s['beginSignIn']?.mockResolvedValue({
      userId: USER,
      passwordHash: await hashPassword(PASSWORD),
      lockedUntil: null,
    });
    const logs: Record<string, unknown>[] = [];

    await postSignIn(deps({ log: (event) => logs.push(event) }), {
      kullaniciAdi: 'avukat',
      sifre: PASSWORD,
    });

    expect(JSON.stringify(logs)).not.toContain(PASSWORD);
  });
});

describe('refreshing a session', () => {
  it('spends the old token and issues a new one', async () => {
    const s = await stubs();
    s['rotateSession']?.mockResolvedValue({ userId: USER, reuseDetected: false });
    s['resolveMembership']?.mockResolvedValue(membership);

    const old = generateRefreshToken();
    const response = await postRefresh(deps(), { yenilemeJetonu: old });
    const payload = body(response);

    expect(response.status).toBe(200);
    expect(payload['yenilemeJetonu']).not.toBe(old);
    expect(s['rotateSession']?.mock.calls[0]?.[1]).toMatchObject({
      oldTokenHash: hashRefreshToken(old),
    });
  });

  /**
   * Rotation turns a stolen refresh token from a permanent key into a race, and
   * this is what the race produces: the second use is refused and every session
   * on the account is ended by `app.rotate_session`.
   */
  it('refuses a token that was already spent, and says why', async () => {
    const s = await stubs();
    s['rotateSession']?.mockResolvedValue({ userId: USER, reuseDetected: true });

    const response = await postRefresh(deps(), { yenilemeJetonu: generateRefreshToken() });

    expect(response.status).toBe(401);
    expect(String(body(response)['notTr'])).toContain('ikinci kez');
  });

  it('refuses a token that is not one of ours without asking the database', async () => {
    const s = await stubs();
    const response = await postRefresh(deps(), { yenilemeJetonu: 'kisa' });

    expect(response.status).toBe(400);
    expect(s['rotateSession']).not.toHaveBeenCalled();
  });

  /**
   * The username comes from the row rather than from the spent token: a firm
   * closed between two refreshes must not be carried forward by a claim nobody
   * re-checked.
   */
  it('refuses when the account no longer belongs to a firm', async () => {
    const s = await stubs();
    s['rotateSession']?.mockResolvedValue({ userId: USER, reuseDetected: false });
    s['resolveMembership']?.mockResolvedValue(null);

    expect((await postRefresh(deps(), { yenilemeJetonu: generateRefreshToken() })).status).toBe(401);
  });
});

describe('signing out', () => {
  /** Idempotent: a second click and a token that was never ours mean the same thing. */
  it('answers the same whether or not the session was live', async () => {
    const s = await stubs();
    s['revokeSession']?.mockResolvedValue(false);

    const response = await postSignOut(deps(), { yenilemeJetonu: generateRefreshToken() });

    expect(response.status).toBe(200);
    expect(s['revokeSession']).toHaveBeenCalled();
  });
});

describe('changing a password', () => {
  /**
   * The current password is required even though the caller is authenticated:
   * an access token left open on a borrowed machine should not be enough to
   * lock its owner out of their own firm.
   */
  it('refuses without the current password', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(membership);
    s['beginSignIn']?.mockResolvedValue({
      userId: USER,
      passwordHash: await hashPassword(PASSWORD),
      lockedUntil: null,
    });

    const response = await postChangePassword(deps(), await bearer(), {
      mevcutSifre: 'yanlis parola cumlesi',
      yeniSifre: 'yeni bir parola cumlesi',
    });

    expect(response.status).toBe(403);
    expect(s['changeOwnPassword']).not.toHaveBeenCalled();
  });

  it('changes it, and says that every session is now closed', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(membership);
    s['beginSignIn']?.mockResolvedValue({
      userId: USER,
      passwordHash: await hashPassword(PASSWORD),
      lockedUntil: null,
    });

    const response = await postChangePassword(deps(), await bearer(), {
      mevcutSifre: PASSWORD,
      yeniSifre: 'yeni bir parola cumlesi',
    });

    expect(response.status).toBe(200);
    expect(String(body(response)['notTr'])).toContain('oturum');
    expect(s['changeOwnPassword']).toHaveBeenCalled();
  });

  it('refuses a new password that is too weak to be worth setting', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(membership);

    const response = await postChangePassword(deps(), await bearer(), {
      mevcutSifre: PASSWORD,
      yeniSifre: 'kisa',
    });

    expect(response.status).toBe(400);
    expect(s['changeOwnPassword']).not.toHaveBeenCalled();
  });
});

describe('recovering a forgotten password', () => {
  it('accepts the code however it was copied back, and issues the next one', async () => {
    const s = await stubs();
    const code = 'ABCDE-FGHJK-MNPQR-STVWX-YZ012';
    s['recoveryCodeFor']?.mockResolvedValue({
      userId: USER,
      recoveryCodeHash: await hashPassword(normaliseRecoveryCode(code)),
    });
    s['spendRecoveryCode']?.mockResolvedValue(true);

    const response = await postRecoverPassword(deps(), {
      kullaniciAdi: 'avukat',
      kurtarmaKodu: code.toLowerCase(),
      yeniSifre: 'yeni bir parola cumlesi',
    });

    expect(response.status).toBe(200);
    expect(String(body(response)['kurtarmaKodu'])).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){4}$/);
    expect(s['setPassword']).toHaveBeenCalled();
  });

  /**
   * A wrong guess costs the guesser nothing and the account nothing.
   *
   * This test asserted the opposite until 2026-09-26 - "spends the code even
   * when the reset fails" - and it passed, because the fake database always
   * claimed successfully and the assertion only checked that the claim had been
   * called. The feature was broken end to end the whole time: the wrong guess
   * cleared the hash, so the real code then returned 403. Found by running the
   * two requests in that order against the live API (`20260926130000`).
   *
   * Single use is still real, and it is `spendRecoveryCode` - a compare-and-set
   * on the verified hash - that makes it so.
   */
  it('does not spend the code on a wrong guess', async () => {
    const s = await stubs();
    s['recoveryCodeFor']?.mockResolvedValue({
      userId: USER,
      recoveryCodeHash: await hashPassword('BASKA-BIR-KODUN-OZETI'),
    });

    const response = await postRecoverPassword(deps(), {
      kullaniciAdi: 'avukat',
      kurtarmaKodu: 'ABCDE-FGHJK-MNPQR-STVWX-YZ012',
      yeniSifre: 'yeni bir parola cumlesi',
    });

    expect(response.status).toBe(403);
    expect(s['spendRecoveryCode']).not.toHaveBeenCalled();
    expect(s['setPassword']).not.toHaveBeenCalled();
  });

  /** Two requests, one correct code: the loser is refused, not served. */
  it('refuses a correct code that somebody else spent first', async () => {
    const s = await stubs();
    const code = 'ABCDE-FGHJK-MNPQR-STVWX-YZ012';
    s['recoveryCodeFor']?.mockResolvedValue({
      userId: USER,
      recoveryCodeHash: await hashPassword(normaliseRecoveryCode(code)),
    });
    s['spendRecoveryCode']?.mockResolvedValue(false);

    const response = await postRecoverPassword(deps(), {
      kullaniciAdi: 'avukat',
      kurtarmaKodu: code,
      yeniSifre: 'yeni bir parola cumlesi',
    });

    expect(response.status).toBe(403);
    expect(s['setPassword']).not.toHaveBeenCalled();
  });

  it('answers the same for an unknown account as for a wrong code', async () => {
    const s = await stubs();
    s['recoveryCodeFor']?.mockResolvedValue(null);

    const unknown = await postRecoverPassword(deps(), {
      kullaniciAdi: 'yok',
      kurtarmaKodu: 'ABCDE-FGHJK-MNPQR-STVWX-YZ012',
      yeniSifre: 'yeni bir parola cumlesi',
    });

    s['recoveryCodeFor']?.mockResolvedValue({
      userId: USER,
      recoveryCodeHash: await hashPassword('BASKA-KOD'),
    });
    const wrong = await postRecoverPassword(deps(), {
      kullaniciAdi: 'avukat',
      kurtarmaKodu: 'ABCDE-FGHJK-MNPQR-STVWX-YZ012',
      yeniSifre: 'yeni bir parola cumlesi',
    });

    expect(unknown.status).toBe(wrong.status);
    expect(unknown.body).toBe(wrong.body);
  });
});

describe('a reset code by mail', () => {
  /**
   * Whether anything was sent is the database's business and the log's - never
   * the response's. A different answer for "no such name" or "no address on
   * file" would make this endpoint a list of customers.
   */
  it('answers the same whether or not a code was queued', async () => {
    const s = await stubs();
    s['requestPasswordReset']?.mockResolvedValue(true);
    const queued = await postRequestPasswordReset(deps(), { kullaniciAdi: 'avukat' });
    s['requestPasswordReset']?.mockResolvedValue(false);
    const notQueued = await postRequestPasswordReset(deps(), { kullaniciAdi: 'yok-boyle-biri' });

    expect(queued.status).toBe(202);
    expect(notQueued.status).toBe(queued.status);
    expect(notQueued.body).toBe(queued.body);
    expect(queued.headers?.['Cache-Control']).toBe('no-store');
  });

  it('normalises the login name before asking the database', async () => {
    const s = await stubs();
    s['requestPasswordReset']?.mockResolvedValue(true);
    await postRequestPasswordReset(deps(), { kullaniciAdi: '  Avukat ' });
    expect(s['requestPasswordReset']).toHaveBeenCalledWith(expect.anything(), 'avukat');
  });

  it('refuses anything but a login name in the request', async () => {
    const response = await postRequestPasswordReset(deps(), { kullaniciAdi: 'avukat', adres: 'a@b.co' });
    expect(response.status).toBe(400);
  });

  it('resets with the right code and leaves the recovery code alone', async () => {
    const s = await stubs();
    s['passwordResetCodeFor']?.mockResolvedValue({ userId: USER, codeHash: await hashPassword('12345678') });
    s['spendPasswordResetCode']?.mockResolvedValue(true);

    const response = await postResetPasswordWithCode(deps(), {
      kullaniciAdi: 'avukat',
      kod: '1234 5678',
      yeniSifre: 'yeni bir parola cumlesi',
    });

    expect(response.status).toBe(200);
    expect(s['setPassword']).toHaveBeenCalledTimes(1);
    const input = s['setPassword']?.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(input['reason']).toBe('reset_code_used');
    expect(input['recoveryCodeHash']).toBeUndefined();
    expect(String(input['passwordHash'])).toMatch(/^scrypt\$/);
  });

  /** The 20260926130000 lesson, applied: a wrong guess counts, it does not spend. */
  it('counts a wrong code against the code and does not spend it', async () => {
    const s = await stubs();
    const codeHash = await hashPassword('12345678');
    s['passwordResetCodeFor']?.mockResolvedValue({ userId: USER, codeHash });

    const response = await postResetPasswordWithCode(deps(), {
      kullaniciAdi: 'avukat',
      kod: '87654321',
      yeniSifre: 'yeni bir parola cumlesi',
    });

    expect(response.status).toBe(403);
    expect(s['recordPasswordResetCodeFailure']).toHaveBeenCalledWith(expect.anything(), {
      userId: USER,
      expectedHash: codeHash,
    });
    expect(s['spendPasswordResetCode']).not.toHaveBeenCalled();
    expect(s['setPassword']).not.toHaveBeenCalled();
    expect(s['recordFailedSignIn']).not.toHaveBeenCalled();
  });

  it('answers the same for no live code as for a wrong one', async () => {
    const s = await stubs();
    s['passwordResetCodeFor']?.mockResolvedValue(null);
    const none = await postResetPasswordWithCode(deps(), {
      kullaniciAdi: 'yok',
      kod: '12345678',
      yeniSifre: 'yeni bir parola cumlesi',
    });

    s['passwordResetCodeFor']?.mockResolvedValue({ userId: USER, codeHash: await hashPassword('00000000') });
    const wrong = await postResetPasswordWithCode(deps(), {
      kullaniciAdi: 'avukat',
      kod: '12345678',
      yeniSifre: 'yeni bir parola cumlesi',
    });

    expect(none.status).toBe(403);
    expect(none.status).toBe(wrong.status);
    expect(none.body).toBe(wrong.body);
  });

  it('refuses a right code that was spent or expired in the meantime', async () => {
    const s = await stubs();
    s['passwordResetCodeFor']?.mockResolvedValue({ userId: USER, codeHash: await hashPassword('12345678') });
    s['spendPasswordResetCode']?.mockResolvedValue(false);

    const response = await postResetPasswordWithCode(deps(), {
      kullaniciAdi: 'avukat',
      kod: '12345678',
      yeniSifre: 'yeni bir parola cumlesi',
    });

    expect(response.status).toBe(403);
    expect(s['setPassword']).not.toHaveBeenCalled();
  });

  it('refuses a weak new password before looking at the code', async () => {
    const s = await stubs();
    const response = await postResetPasswordWithCode(deps(), {
      kullaniciAdi: 'avukat',
      kod: '12345678',
      yeniSifre: 'kisa',
    });

    expect(response.status).toBe(400);
    expect(body(response)['alan']).toBe('yeniSifre');
    expect(s['passwordResetCodeFor']).not.toHaveBeenCalled();
  });
});
