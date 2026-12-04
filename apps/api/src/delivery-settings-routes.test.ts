import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenError, type AuthProvider } from '@mr/core';
import type { Database } from '@mr/db';
import { getDeliverySettingsRoute, patchDeliverySettingsRoute } from './delivery-settings-routes.js';

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, resolveMembership: vi.fn(), getDeliverySettings: vi.fn(), setDeliverySettings: vi.fn() };
});

type Mock = ReturnType<typeof vi.fn>;
const stubs = async () => (await import('@mr/db')) as unknown as Record<string, Mock>;

const auth: AuthProvider = {
  name: 'test',
  verify: async () => ({ subject: '22222222-2222-4222-8222-222222222222', username: 'avukat', expiresAt: new Date(Date.now() + 3_600_000), issuedAt: new Date() }),
};
const deps = { db: {} as Database, auth, log: () => {} };
const bearer = 'Bearer t';
const saved = { digestHourLocal: 18, digestCadence: 'weekly', digestWeekday: 5, brandColor: '#1f4e79' };

async function asRole(role: 'owner' | 'lawyer' | 'assistant') {
  (await stubs())['resolveMembership']?.mockResolvedValue({
    orgId: '11111111-1111-4111-8111-111111111111',
    userId: '33333333-3333-4333-8333-333333333333',
    email: 'avukat@buro.example',
    role,
    planKey: 'buro',
    subscriptionStatus: 'active',
    periodEnd: null,
    subscriptionLive: true, pendingLegal: [], passwordUpdatedAt: new Date(0),
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  await asRole('lawyer');
  const s = await stubs();
  s['getDeliverySettings']?.mockResolvedValue(saved);
  s['setDeliverySettings']?.mockResolvedValue(saved);
});

async function read(response: Promise<{ status: number; body: string }>) {
  const r = await response;
  return { status: r.status, body: JSON.parse(r.body) as Record<string, unknown> };
}

describe('client email settings', () => {
  it('says the rhythm in words', async () => {
    const out = await read(getDeliverySettingsRoute(deps, bearer));
    expect(out.body).toMatchObject({ saat: 18, siklik: 'haftalik', gun: 5, markaRengi: '#1f4e79' });
    expect(String(out.body['notTr'])).toContain('Haftada bir: Cuma, saat 18:00.');
  });

  it('changes only what is sent, and lower-cases a colour', async () => {
    const s = await stubs();
    await read(patchDeliverySettingsRoute(deps, bearer, { siklik: 'haftalik', markaRengi: '#1F4E79' }));
    expect(s['setDeliverySettings']).toHaveBeenCalledWith(expect.anything(), expect.any(String), {
      digestCadence: 'weekly',
      brandColor: '#1f4e79',
    });
  });

  it('removes a colour with null, and refuses what is not a colour or a day', async () => {
    const s = await stubs();
    await read(patchDeliverySettingsRoute(deps, bearer, { markaRengi: null }));
    expect(s['setDeliverySettings']).toHaveBeenLastCalledWith(expect.anything(), expect.any(String), { brandColor: null });
    for (const bad of [{ markaRengi: 'red' }, { gun: 0 }, { saat: 24 }, { imza: 'Av. Ayşe Yılmaz' }, {}]) {
      expect((await read(patchDeliverySettingsRoute(deps, bearer, bad))).status).toBe(400);
    }
  });

  it('is a lawyer’s or the owner’s to change', async () => {
    await asRole('assistant');
    await expect(patchDeliverySettingsRoute(deps, bearer, { saat: 9 })).rejects.toBeInstanceOf(ForbiddenError);
  });
});
