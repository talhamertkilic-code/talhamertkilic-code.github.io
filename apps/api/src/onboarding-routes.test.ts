import { SignJWT } from 'jose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSupabaseAuthProvider } from '@mr/core';
import type { Database } from '@mr/db';
import { getMe, postSignUp, type OnboardingDeps } from './onboarding-routes.js';

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, signUp: vi.fn(), currentContext: vi.fn() };
});

type Mock = ReturnType<typeof vi.fn>;

async function stubs(): Promise<{ signUp: Mock; currentContext: Mock }> {
  return (await import('@mr/db')) as unknown as { signUp: Mock; currentContext: Mock };
}

const secret = 'a-long-enough-secret-for-the-onboarding-route-tests';
const ORG = '11111111-1111-4111-8111-111111111111';

function deps(over: Partial<OnboardingDeps> = {}): OnboardingDeps {
  return {
    db: {} as Database,
    auth: createSupabaseAuthProvider({ jwtSecret: secret }),
    ...over,
  };
}

async function bearer(email = 'avukat@buro.av.tr'): Promise<string> {
  const token = await new SignJWT({ email })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject('auth-subject-1')
    .setAudience('authenticated')
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(secret));
  return `Bearer ${token}`;
}

const created = {
  userId: 'u1',
  orgId: ORG,
  orgSlug: 'b3f9a1c2d7e',
  role: 'owner' as const,
  planKey: 'solo',
};

const context = {
  userId: 'u1',
  email: 'avukat@buro.av.tr',
  orgId: ORG,
  orgSlug: 'b3f9a1c2d7e',
  role: 'owner' as const,
  planKey: 'solo',
  planNameTr: 'Solo',
  pricingMode: 'unpriced',
  subscriptionStatus: 'trialing',
  clientDeliveryEnabled: false,
  dpaAcceptedAt: null,
  activeSourceCount: 2,
  availableSourceCount: 2,
};

beforeEach(() => vi.clearAllMocks());

describe('creating a firm', () => {
  /**
   * The gap this closes. Before it, organizations, users and memberships were
   * created only by a demo script: a person could authenticate perfectly well and
   * be refused by every endpoint forever, because `app.resolve_membership` had
   * nothing to resolve.
   */
  it('creates the firm from a valid token alone', async () => {
    const s = await stubs();
    s.signUp.mockResolvedValue(created);

    const response = await postSignUp(deps(), await bearer(), {});

    expect(response.status).toBe(201);
    expect(s.signUp).toHaveBeenCalledWith({}, {
      authSubject: 'auth-subject-1',
      email: 'avukat@buro.av.tr',
    });
  });

  /**
   * The identity comes from the verified token, never from the body. A caller
   * that could name its own auth subject could join somebody else's firm.
   */
  it('takes the identity from the token rather than the body', async () => {
    const s = await stubs();
    s.signUp.mockResolvedValue(created);

    await postSignUp(deps(), await bearer(), {
      authSubject: 'baskasi',
      email: 'baskasi@x.com',
    } as unknown);

    // `.strict()` refuses the extra fields outright, so nothing reaches signUp.
    expect(s.signUp).not.toHaveBeenCalled();
  });

  it('refuses a caller with no token', async () => {
    await expect(postSignUp(deps(), undefined, {})).rejects.toThrow();
  });

  /**
   * No firm name and no person's name are asked for or kept (2026-09-13). A
   * caller that still sends one is refused rather than having it silently
   * dropped, so an old client cannot believe the name was stored.
   */
  it('refuses a firm name or a person name instead of storing it', async () => {
    const s = await stubs();

    expect((await postSignUp(deps(), await bearer(), { buroAdi: 'Yılmaz Hukuk' })).status).toBe(400);
    expect((await postSignUp(deps(), await bearer(), { adSoyad: 'Av. Test' })).status).toBe(400);
    expect(s.signUp).not.toHaveBeenCalled();
  });

  /**
   * Solo, and the response says why. Büro makes the firm a data controller over
   * their clients' personal data, which is a decision they take deliberately
   * rather than one we take for them at signup.
   */
  it('opens the firm on Solo and says what the next tier means', async () => {
    const s = await stubs();
    s.signUp.mockResolvedValue(created);

    const body = JSON.parse(
      (await postSignUp(deps(), await bearer(), {})).body as string,
    );

    expect(body.paket).toBe('solo');
    expect(body.notTr).toContain('veri sorumlusu');
    expect(s.signUp.mock.calls[0]?.[1]).not.toHaveProperty('planKey');
  });

  /**
   * The price table sells a five-day trial of Büro and the card links to
   * /kayit?paket=buro. Until 2026-09-17 that parameter reached nothing: every
   * firm opened on Solo, where client delivery is off and the seat ceiling is
   * one, so a firm that took the site at its word spent its first morning
   * being refused by a database rule.
   */
  it('opens the firm on the package the card sold', async () => {
    const s = await stubs();
    s.signUp.mockResolvedValue({ ...created, planKey: 'buro' });

    const body = JSON.parse(
      (await postSignUp(deps(), await bearer(), { paket: 'buro' })).body as string,
    );

    expect(s.signUp.mock.calls[0]?.[1]).toMatchObject({ planKey: 'buro' });
    expect(body.paket).toBe('buro');
    expect(body.notTr).toContain('Veri İşleyen Sözleşmesi');
  });

  /**
   * Partner is quoted rather than sold, so there is nothing for a trial of it
   * to become. Refused by the schema before it reaches the database, which
   * refuses it again.
   */
  it('refuses a trial of a package that is not sold', async () => {
    const s = await stubs();
    s.signUp.mockResolvedValue(created);

    const response = await postSignUp(deps(), await bearer(), { paket: 'partner' });

    expect(response.status).toBe(400);
    expect(s.signUp).not.toHaveBeenCalled();
  });

  /** A double-submitted form is not a request for a second law firm. */
  it('returns the existing firm rather than failing on a second call', async () => {
    const s = await stubs();
    s.signUp.mockResolvedValue(created);

    const first = await postSignUp(deps(), await bearer(), {});
    const second = await postSignUp(deps(), await bearer(), {});

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(JSON.parse(second.body as string).buro.id).toBe(ORG);
  });

  it('logs the creation without the address of the person who made it', async () => {
    const s = await stubs();
    s.signUp.mockResolvedValue(created);
    const logged: Record<string, unknown>[] = [];

    await postSignUp(deps({ log: (e) => logged.push(e) }), await bearer(), {});

    expect(JSON.stringify(logged)).not.toContain('@');
    expect(logged[0]).toMatchObject({ event: 'organization_created', orgId: ORG });
  });
});

describe('who am I', () => {
  it('answers with the firm, the plan and what it may do', async () => {
    const s = await stubs();
    s.currentContext.mockResolvedValue(context);

    const body = JSON.parse((await getMe(deps(), await bearer())).body as string);

    expect(body.buro.kisaAd).toBe('b3f9a1c2d7e');
    expect(body.buro).not.toHaveProperty('ad');
    expect(body.kullanici).not.toHaveProperty('adSoyad');
    expect(body.paket).toMatchObject({ anahtar: 'solo', muvekkileGonderim: false });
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
    expect(JSON.parse(response.body as string).eylem).toBe('baslangic');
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
