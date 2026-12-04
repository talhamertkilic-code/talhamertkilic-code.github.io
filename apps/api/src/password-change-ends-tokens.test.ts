import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthError, createPasswordAuthProvider, issueAccessToken } from '@mr/core';
import type { Database } from '@mr/db';
import { authenticate, authErrorResponse, issuedBeforePasswordChange } from './authenticate.js';
import { postAcceptInvitation, type MemberDeps } from './member-routes.js';
import { getMe } from './onboarding-routes.js';

/**
 * A changed password ends the access token too (`20261005130000`).
 *
 * Found in the end-to-end run of the mailed reset code: the reset revoked every
 * refresh token and said "tüm oturumlar kapatıldı", and the access token in the
 * old browser still answered GET /ben for up to fifteen minutes - the window a
 * person resetting a stolen password is trying to close.
 */

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    resolveMembership: vi.fn(),
    passwordChangedAt: vi.fn(),
    currentContext: vi.fn(),
    acceptInvitation: vi.fn(),
  };
});

type Mock = ReturnType<typeof vi.fn>;
async function stubs(): Promise<Record<string, Mock>> {
  return (await import('@mr/db')) as unknown as Record<string, Mock>;
}

const SECRET = 'a-long-enough-secret-for-the-token-cutoff-tests-0123456789';
const USER = '33333333-3333-4333-8333-333333333333';
const ORG = '11111111-1111-4111-8111-111111111111';
const deps = { db: {} as Database, auth: createPasswordAuthProvider({ secret: SECRET }) };

function membership(passwordUpdatedAt: Date) {
  return {
    userId: USER,
    orgId: ORG,
    role: 'owner' as const,
    username: 'avukat',
    planKey: 'solo',
    subscriptionStatus: 'active',
    periodEnd: null,
    subscriptionLive: true,
    pendingLegal: [],
    passwordUpdatedAt,
  };
}

async function bearerIssuedAt(at: Date): Promise<string> {
  const { token } = await issueAccessToken({ userId: USER, username: 'avukat' }, { secret: SECRET, now: () => at });
  return `Bearer ${token}`;
}

beforeEach(() => vi.clearAllMocks());

describe('a changed password ends the access token too', () => {
  it('refuses a token issued before the password changed, as an ordinary 401', async () => {
    const s = await stubs();
    const issued = new Date(Date.now() - 60_000);
    s['resolveMembership']?.mockResolvedValue(membership(new Date(issued.getTime() + 30_000)));

    const refusal = await authenticate(deps, await bearerIssuedAt(issued)).catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(AuthError);
    expect((refusal as AuthError).reason).toBe('credentials_changed');
    // Said the same way as every other bad token: the reason is not the caller's.
    expect(authErrorResponse(refusal)?.status).toBe(401);
    expect(authErrorResponse(refusal)?.body).toBe(JSON.stringify({ error: 'Kimlik doğrulanamadı.' }));
  });

  it('accepts a token issued after the change', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(membership(new Date(Date.now() - 60_000)));

    const user = await authenticate(deps, await bearerIssuedAt(new Date()));
    expect(user.userId).toBe(USER);
  });

  /**
   * `iat` is whole seconds from our clock; the change is microseconds from the
   * database's. Signing in within the same second as a reset must still work.
   */
  it('lets a sign-in in the same second as the reset through', () => {
    const changed = new Date('2026-10-05T12:00:00.900Z');
    const issuedSameSecond = new Date('2026-10-05T12:00:00.000Z');
    expect(issuedBeforePasswordChange(issuedSameSecond, changed)).toBe(false);
    expect(issuedBeforePasswordChange(new Date('2026-10-05T11:59:50.000Z'), changed)).toBe(true);
  });
});

/**
 * The two endpoints that verify a token without `authenticate()` - one serves a
 * firm with nothing accepted yet, the other a caller with no firm yet - apply
 * the same cutoff (`20261005140000`). GET /ben was the one the end-to-end run
 * caught answering 200 to the old session.
 */
describe('the doors that read the token themselves', () => {
  it('GET /ben refuses a token from before the reset', async () => {
    const s = await stubs();
    const issued = new Date(Date.now() - 60_000);
    s['passwordChangedAt']?.mockResolvedValue(new Date(issued.getTime() + 30_000));

    const refusal = await getMe(deps, await bearerIssuedAt(issued)).catch((e: unknown) => e);
    expect((refusal as AuthError).reason).toBe('credentials_changed');
    expect(s['currentContext']).not.toHaveBeenCalled();
  });

  it('POST /davet/kabul refuses one too, before touching the invitation', async () => {
    const s = await stubs();
    const issued = new Date(Date.now() - 60_000);
    s['passwordChangedAt']?.mockResolvedValue(new Date(issued.getTime() + 30_000));
    const memberDeps = { ...deps, acceptDb: {} as Database } as unknown as MemberDeps;

    const refusal = await postAcceptInvitation(memberDeps, await bearerIssuedAt(issued), {
      davetKodu: 'x'.repeat(32),
    }).catch((e: unknown) => e);
    expect((refusal as AuthError).reason).toBe('credentials_changed');
    expect(s['acceptInvitation']).not.toHaveBeenCalled();
  });

  it('a token naming a user who no longer exists is refused', async () => {
    const s = await stubs();
    s['passwordChangedAt']?.mockResolvedValue(null);
    const refusal = await getMe(deps, await bearerIssuedAt(new Date())).catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(AuthError);
  });
});
