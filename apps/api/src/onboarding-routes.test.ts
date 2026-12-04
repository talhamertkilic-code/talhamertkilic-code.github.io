import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPasswordAuthProvider, issueAccessToken } from '@mr/core';
import type { Database } from '@mr/db';
import { getMe, type OnboardingDeps } from './onboarding-routes.js';

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, currentContext: vi.fn(), passwordChangedAt: vi.fn(async () => new Date(0)) };
});

type Mock = ReturnType<typeof vi.fn>;

async function stubs(): Promise<{ currentContext: Mock }> {
  return (await import('@mr/db')) as unknown as { currentContext: Mock };
}

/** The `sub` claim is `users.id` now, so it has to look like one. */
const SUBJECT = '33333333-3333-4333-8333-333333333333';
const secret = 'a-long-enough-secret-for-the-onboarding-route-tests';
const ORG = '11111111-1111-4111-8111-111111111111';

function deps(over: Partial<OnboardingDeps> = {}): OnboardingDeps {
  return {
    db: {} as Database,
    auth: createPasswordAuthProvider({ secret }),
    ...over,
  };
}

async function bearer(username = 'avukat'): Promise<string> {
  const { token } = await issueAccessToken(
    { userId: SUBJECT, username },
    { secret },
  );
  return `Bearer ${token}`;
}

const context = {
  userId: 'u1',
  username: 'avukat',
  orgId: ORG,
  orgSlug: 'b3f9a1c2d7e',
  role: 'owner' as const,
  planKey: 'solo',
  planNameTr: 'Solo',
  pricingMode: 'unpriced',
  subscriptionStatus: 'trialing',
  subscriptionLive: true,
  currentPeriodEnd: new Date('2026-10-02T00:00:00Z'),
  clientDeliveryEnabled: false,
  dpaAcceptedAt: null,
  pendingLegal: [], passwordUpdatedAt: new Date(0),
  activeSourceCount: 2,
  availableSourceCount: 2,
};

beforeEach(() => vi.clearAllMocks());

describe('who am I', () => {
  it('says the subscription has lapsed even while a status string alone would not', async () => {
    const s = await stubs();
    s.currentContext.mockResolvedValue({
      ...context,
      subscriptionStatus: 'past_due',
      subscriptionLive: false,
      currentPeriodEnd: new Date('2026-09-01T00:00:00Z'),
    });

    const body = JSON.parse((await getMe(deps(), await bearer())).body as string);

    expect(body.paket.abonelikDurumu).toBe('past_due');
    expect(body.paket.abonelikCanli).toBe(false);
  });


  it('answers with the firm, the plan and what it may do', async () => {
    const s = await stubs();
    s.currentContext.mockResolvedValue(context);

    const body = JSON.parse((await getMe(deps(), await bearer())).body as string);

    expect(body.buro.kisaAd).toBe('b3f9a1c2d7e');
    expect(body.buro).not.toHaveProperty('ad');
    expect(body.kullanici).not.toHaveProperty('adSoyad');
    // No address anywhere in the answer: there is none on file to leak.
    expect(JSON.stringify(body)).not.toContain('@');
    expect(body.paket).toMatchObject({
      anahtar: 'solo',
      muvekkileGonderim: false,
      // The same authority the door uses, not a copy of the status string -
      // this is what lets the panel show a lock screen before it ever hits a
      // 402 rather than after.
      abonelikCanli: true,
      donemSonu: '2026-10-02T00:00:00.000Z',
    });
    expect(body.kaynaklar).toMatchObject({ acik: 2, toplam: 2 });
  });

  /**
   * 404, not 401. A valid token with no firm behind it and an invalid token are
   * different situations for the caller: one means "sign in again", the other
   * means "you have not created a firm yet". A front end that cannot tell them
   * apart sends a signed-in person back to the login screen in a loop.
   */
  it('distinguishes "no firm yet" from "not signed in"', async () => {
    const s = await stubs();
    s.currentContext.mockResolvedValue(null);

    const response = await getMe(deps(), await bearer());

    expect(response.status).toBe(404);
    expect(JSON.parse(response.body as string).eylem).toBe('kayit');
  });

  it('refuses an unauthenticated caller', async () => {
    await expect(getMe(deps(), undefined)).rejects.toThrow();
  });

  /**
   * The entitlement travels from `app.org_has_entitlement`, which is the single
   * authority. The panel uses it to decide what to draw and never to decide what
   * is allowed.
   */
  it('reports client delivery as the database answered it', async () => {
    const s = await stubs();
    s.currentContext.mockResolvedValue({ ...context, planKey: 'buro', clientDeliveryEnabled: true });

    const body = JSON.parse((await getMe(deps(), await bearer())).body as string);

    expect(body.paket.muvekkileGonderim).toBe(true);
  });

  it('never caches, since a plan change must not read as the old plan', async () => {
    const s = await stubs();
    s.currentContext.mockResolvedValue(context);

    expect((await getMe(deps(), await bearer())).headers?.['Cache-Control']).toContain('no-store');
  });
});
