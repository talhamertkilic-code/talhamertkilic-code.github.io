import { SignJWT } from 'jose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSupabaseAuthProvider } from '@mr/core';
import type { Database } from '@mr/db';
import { getWatchList } from './watch-routes.js';
import { exportSubject, type DsrDeps } from './dsr-routes.js';
import { getPartnerInquiries, type MemberDeps } from './member-routes.js';
import { authErrorResponse, disconnectMailbox, startGoogleFlow, type OAuthDeps } from './oauth-routes.js';

/**
 * What happens when the five days are up.
 *
 * Until 2026-09-17 the answer was "nothing". No route looked at the
 * subscription and `org_has_entitlement` only closed client delivery, so every
 * firm kept the whole of Solo - all the sources, the eight styles, the watch
 * list, the calendar, the exports - free and forever. The trial was not a trial
 * of anything; it was the product.
 *
 * So the gate is closed by default, in `authenticate`, because a gate each
 * route has to remember to close is a gate that will be open on the route
 * somebody adds next month. These tests hold two things: that an ordinary
 * product call is refused when the subscription has lapsed, and that the few
 * duties which outlive a subscription are not.
 */

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    resolveMembership: vi.fn(),
    listWatchedLaws: vi.fn(async () => []),
    exportSubjectData: vi.fn(async () => ({ recipient: null })),
    partnerInquiries: vi.fn(async () => []),
    revokeMailbox: vi.fn(async () => ({ revoked: true })),
    beginOAuthFlow: vi.fn(async () => undefined),
    withTenant: vi.fn(async (_db: unknown, _org: string, fn: (tx: unknown) => Promise<unknown>) =>
      fn({ execute: vi.fn(async () => []) }),
    ),
  };
});

type Mock = ReturnType<typeof vi.fn>;
async function stubs(): Promise<{ resolveMembership: Mock }> {
  return (await import('@mr/db')) as unknown as { resolveMembership: Mock };
}

const secret = 'a-long-enough-secret-for-the-subscription-gate-tests';
const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '33333333-3333-4333-8333-333333333333';

function member(live: boolean, status = live ? 'active' : 'expired') {
  return {
    userId: USER,
    orgId: ORG,
    role: 'owner' as const,
    email: 'sahip@buro.example',
    planKey: 'buro',
    subscriptionStatus: status,
    periodEnd: new Date('2026-09-16T00:00:00Z'),
    subscriptionLive: live,
  };
}

function deps(): OAuthDeps & DsrDeps & MemberDeps {
  return {
    db: {} as Database,
    auth: createSupabaseAuthProvider({ jwtSecret: secret }),
    clientId: 'id',
    clientSecret: 'secret',
    redirectUri: 'https://mevzudar.com/auth/google/callback',
    appUrl: 'https://mevzudar.com',
    encryptionKey: Buffer.alloc(32, 7),
    contact: { email: 'info@mevzudar.example' },
  } as unknown as OAuthDeps & DsrDeps & MemberDeps;
}

async function bearer(): Promise<string> {
  const token = await new SignJWT({ email: 'sahip@buro.example' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject('auth-subject')
    .setAudience('authenticated')
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(secret));
  return `Bearer ${token}`;
}

beforeEach(async () => {
  vi.clearAllMocks();
});

describe('a lapsed subscription', () => {
  it('refuses an ordinary product call', async () => {
    (await stubs()).resolveMembership.mockResolvedValue(member(false));

    const response = await getWatchList(deps(), await bearer()).catch((error: unknown) =>
      authErrorResponse(error),
    );

    expect(response?.status).toBe(402);
  });

  /**
   * 402 rather than 403: nothing is wrong with who the caller is, and the way
   * out is a subscription rather than a different account. The panel shows a
   * different screen for each, so the wire has to tell them apart.
   */
  it('says what lapsed, and that the firm’s work is still there', async () => {
    (await stubs()).resolveMembership.mockResolvedValue(member(false));

    const response = await getWatchList(deps(), await bearer()).catch((error: unknown) =>
      authErrorResponse(error),
    );
    const body = JSON.parse(response?.body ?? '{}');

    expect(body.abonelik).toMatchObject({ paket: 'buro', durum: 'expired' });
    expect(body.verilerTr).toContain('silinmedi');
    expect(body.error).toContain('abonelik');
  });

  it('refuses connecting a mailbox, which is a paid capability', async () => {
    (await stubs()).resolveMembership.mockResolvedValue(member(false));

    const response = await startGoogleFlow(deps(), await bearer()).catch((error: unknown) =>
      authErrorResponse(error),
    );

    expect(response?.status).toBe(402);
  });

  /**
   * Three things outlive the subscription, each for a reason that has nothing
   * to do with paying: answering a data subject is a KVKK duty, revoking our
   * standing permission to send as the firm is the firm's to revoke, and
   * reaching us about a package is how a lapsed firm starts paying again.
   */
  it('still answers a data subject', async () => {
    (await stubs()).resolveMembership.mockResolvedValue(member(false));

    const response = await exportSubject(deps(), await bearer(), '22222222-2222-4222-8222-222222222222');

    expect(response.status).not.toBe(402);
  });

  it('still lets the firm cut off our access to its mailbox', async () => {
    (await stubs()).resolveMembership.mockResolvedValue(member(false));

    const response = await disconnectMailbox(deps(), await bearer());

    expect(response.status).not.toBe(402);
  });

  it('still lets the firm reach us about a package', async () => {
    (await stubs()).resolveMembership.mockResolvedValue(member(false));

    const response = await getPartnerInquiries(deps(), await bearer());

    expect(response.status).toBe(200);
  });
});

describe('a live subscription', () => {
  it('passes through, whatever the status says about the billing', async () => {
    (await stubs()).resolveMembership.mockResolvedValue(member(true, 'past_due'));

    const response = await getWatchList(deps(), await bearer());

    expect(response.status).toBe(200);
  });

  it('passes through during a trial', async () => {
    (await stubs()).resolveMembership.mockResolvedValue(member(true, 'trialing'));

    const response = await getWatchList(deps(), await bearer());

    expect(response.status).toBe(200);
  });
});
