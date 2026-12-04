import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPasswordAuthProvider, issueAccessToken } from '@mr/core';
import type { Database } from '@mr/db';
import { authErrorResponse } from './authenticate.js';
import { getWatchList } from './watch-routes.js';
import { getClients, type ClientDeps } from './client-routes.js';
import { getMe, type OnboardingDeps } from './onboarding-routes.js';
import { deleteAccount, type AccountDeps } from './account-routes.js';
import { createLegalRoutes, type LegalDeps } from './legal-routes.js';

/**
 * The KVKK notice and the terms, as a gate rather than a link in a footer.
 *
 * Until 2026-09-25 they were exactly that footer link, and "it was on the
 * website" evidences nothing: KVKK article 10 requires the data subject to be
 * informed and article 12 requires us to be able to show that they were.
 *
 * So the gate is closed in `authenticate`, for the same reason the subscription
 * gate is: a gate each route has to remember to close is a gate that will be
 * open on the route somebody adds next month. These tests hold both halves -
 * that an ordinary product call is refused, and that the handful of things
 * which must still work do.
 */

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    resolveMembership: vi.fn(),
    passwordChangedAt: vi.fn(async () => new Date(0)),
    currentContext: vi.fn(),
    listWatchedLaws: vi.fn(async () => []),
    listClients: vi.fn(async () => ({ clients: [], total: 0 })),
    closeAccount: vi.fn(async () => ({ outcome: 'closed', erasedRecipients: 0 })),
    currentLegalVersion: vi.fn(async () => '2026-09-25'),
    acceptLegalDocument: vi.fn(async () => new Date('2026-09-25T10:00:00Z')),
    listLegalAcceptances: vi.fn(async () => []),
  };
});

type Mock = ReturnType<typeof vi.fn>;
async function stubs(): Promise<Record<string, Mock>> {
  return (await import('@mr/db')) as unknown as Record<string, Mock>;
}

const SECRET = 'a-long-enough-secret-for-the-legal-gate-tests-0123456789';
const USER = '33333333-3333-4333-8333-333333333333';
const ORG = '11111111-1111-4111-8111-111111111111';

const deps = {
  db: {} as Database,
  auth: createPasswordAuthProvider({ secret: SECRET }),
  publicBaseUrl: 'https://mevzudar.test',
} as unknown as ClientDeps & OnboardingDeps & AccountDeps & LegalDeps;

const legal = createLegalRoutes(deps as LegalDeps);

function member(pendingLegal: string[]) {
  return {
    userId: USER,
    orgId: ORG,
    role: 'owner' as const,
    username: 'avukat',
    planKey: 'buro',
    subscriptionStatus: 'trialing',
    periodEnd: null,
    subscriptionLive: true,
    pendingLegal,
    passwordUpdatedAt: new Date(0),
  };
}

async function bearer(): Promise<string> {
  const { token } = await issueAccessToken({ userId: USER, username: 'avukat' }, { secret: SECRET });
  return `Bearer ${token}`;
}

async function refusal(call: () => Promise<{ status: number; body: string }>) {
  return call().catch((error: unknown) => authErrorResponse(error));
}

beforeEach(() => vi.clearAllMocks());

describe('a person who has not accepted the texts', () => {
  it('is refused an ordinary product call', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member(['kvkk_aydinlatma']));

    const response = await refusal(async () => getWatchList(deps, await bearer()) as never);

    expect(response?.status).toBe(451);
    expect(s['listWatchedLaws']).not.toHaveBeenCalled();
  });

  /**
   * 451 rather than 403, and rather than 402. The three are different
   * situations for the caller - sign in again, subscribe, accept something -
   * and a panel that cannot tell them apart shows the wrong screen for two of
   * them.
   */
  it('is told which texts are outstanding and what to do', async () => {
    (await stubs())['resolveMembership']?.mockResolvedValue(
      member(['kvkk_aydinlatma', 'kullanim_kosullari']),
    );

    const response = await refusal(async () => getWatchList(deps, await bearer()) as never);
    const payload = JSON.parse(response?.body ?? '{}');

    expect(response?.status).toBe(451);
    expect(payload.bekleyenMetinler).toEqual(['kvkk_aydinlatma', 'kullanim_kosullari']);
    expect(payload.eylem).toBe('yasal-kabul');
  });

  it('is refused client data too, which is the point of the gate', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member(['kvkk_aydinlatma']));

    const response = await refusal(
      async () => getClients(deps, await bearer(), new URLSearchParams()) as never,
    );

    expect(response?.status).toBe(451);
    expect(s['listClients']).not.toHaveBeenCalled();
  });

  /**
   * The DPA is not in this gate. It bites on client data, not on the panel: a
   * Solo firm never needs it, and a firm on Büro is asked for it at the moment
   * it first adds a client, where the database's own gate already is.
   */
  it('is let through when only the firm-wide agreement is outstanding', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member(['veri_isleme_sozlesmesi']));

    const response = await refusal(async () => getWatchList(deps, await bearer()) as never);

    expect(response?.status).toBe(200);
    expect(s['listWatchedLaws']).toHaveBeenCalled();
  });
});

describe('what still works while the texts are outstanding', () => {
  /** How the panel learns what is outstanding. Refusing it would be a closed loop. */
  it('GET /ben answers, and says what is pending', async () => {
    const s = await stubs();
    s['currentContext']?.mockResolvedValue({
      userId: USER,
      username: 'avukat',
      orgId: ORG,
      orgSlug: 'b3f9a1c2d7e',
      role: 'owner',
      planKey: 'solo',
      planNameTr: 'Solo',
      pricingMode: 'unpriced',
      subscriptionStatus: 'trialing',
      clientDeliveryEnabled: false,
      dpaAcceptedAt: null,
      pendingLegal: ['kvkk_aydinlatma'], passwordUpdatedAt: new Date(0),
      activeSourceCount: 2,
      availableSourceCount: 2,
      seatLimit: 1,
      seatsUsed: 1,
      backfilledAt: null,
    });

    const response = await getMe(deps, await bearer());

    expect(response.status).toBe(200);
    expect(JSON.parse(response.body as string).bekleyenMetinler).toEqual(['kvkk_aydinlatma']);
  });

  /** The gate's exit. Refusing this would leave nobody able to get past it. */
  it('accepting one of them is allowed', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member(['kvkk_aydinlatma']));
    const documents = JSON.parse((await legal.getDocuments()).body as string).metinler as Record<
      string,
      string
    >[];

    const response = await legal.postAccept(await bearer(), {
      belge: 'kvkk_aydinlatma',
      surum: '2026-09-25',
      ozet: documents[0]?.['ozet'],
    });

    expect(response.status).toBe(200);
  });

  /**
   * Refusing to let somebody leave until they accept a contract would be the
   * wrong way round, and under KVKK m.7 an erasure request that depends on
   * accepting something is not an erasure request.
   */
  it('closing the account is allowed', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member(['kvkk_aydinlatma', 'kullanim_kosullari']));

    const response = await deleteAccount(deps, await bearer(), { onay: 'HESABIMI KAPAT' });

    expect(response.status).toBe(200);
    expect(s['closeAccount']).toHaveBeenCalled();
  });
});

describe('a person who has accepted them', () => {
  it('passes through', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member([]));

    const response = await getWatchList(deps, await bearer());

    expect(response.status).toBe(200);
    expect(s['listWatchedLaws']).toHaveBeenCalled();
  });
});
