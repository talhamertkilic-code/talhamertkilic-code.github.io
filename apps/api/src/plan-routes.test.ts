import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPasswordAuthProvider, issueAccessToken } from '@mr/core';
import type { Database } from '@mr/db';
import { patchPlan } from './plan-routes.js';

/**
 * Moving a running trial between Solo and Büro.
 *
 * Every decision is `app.choose_trial_plan`'s; what this route owes the owner is
 * the database's own sentence with the right status. Until 2026-10-05 each of
 * those refusals - "the trial is not running", and since then "the package
 * cannot hold your clients or your colleagues" - reached the panel as a 500 with
 * "Beklenmeyen hata".
 */

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, resolveMembership: vi.fn(), chooseTrialPlan: vi.fn() };
});

type Mock = ReturnType<typeof vi.fn>;
async function stubs(): Promise<Record<string, Mock>> {
  return (await import('@mr/db')) as unknown as Record<string, Mock>;
}

const SECRET = 'a-long-enough-secret-for-the-plan-route-tests-0123456789';
const USER = '33333333-3333-4333-8333-333333333333';
const ORG = '11111111-1111-4111-8111-111111111111';
const deps = { db: {} as Database, auth: createPasswordAuthProvider({ secret: SECRET }) };

async function bearer(): Promise<string> {
  const { token } = await issueAccessToken({ userId: USER, username: 'sahip' }, { secret: SECRET });
  return `Bearer ${token}`;
}

/** What a Drizzle query error looks like: the wrapper, with the database's error as its cause. */
function databaseRefusal(code: string, message: string): Error {
  const cause = Object.assign(new Error(message), { code });
  return new Error('Failed query: select * from app.choose_trial_plan($1, $2)', { cause });
}

beforeEach(async () => {
  vi.clearAllMocks();
  const s = await stubs();
  s['resolveMembership']?.mockResolvedValue({
    userId: USER,
    orgId: ORG,
    role: 'owner',
    username: 'sahip',
    planKey: 'buro',
    subscriptionStatus: 'trialing',
    periodEnd: null,
    subscriptionLive: true,
    pendingLegal: [],
    passwordUpdatedAt: new Date(0),
  });
});

describe('PATCH /paket', () => {
  it('says what each package holds after the move', async () => {
    const s = await stubs();
    s['chooseTrialPlan']?.mockResolvedValue({ planKey: 'solo', trialEndsAt: new Date('2026-10-09T00:00:00Z') });

    const response = await patchPlan(deps, await bearer(), { paket: 'solo' });
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)['notTr']).toMatch(/50 müvekkile kadar/);
  });

  it('passes on "the package cannot hold the firm" as a conflict, in the database’s words', async () => {
    const s = await stubs();
    const sentence =
      'Bu pakete geçmek için müvekkil sayınızın 50 ya da altında olması gerekir; şu an 51 müvekkiliniz var. Fazlasını listeden çıkarıp yeniden deneyin.';
    s['chooseTrialPlan']?.mockRejectedValue(databaseRefusal('23001', sentence));

    const response = await patchPlan(deps, await bearer(), { paket: 'solo' });
    expect(response.status).toBe(409);
    expect(JSON.parse(response.body)).toEqual({ error: sentence });
  });

  it('passes on "the trial is not running" as a refusal', async () => {
    const s = await stubs();
    s['chooseTrialPlan']?.mockRejectedValue(
      databaseRefusal('42501', 'Paket yalnızca deneme süresi içinde değiştirilebilir.'),
    );

    const response = await patchPlan(deps, await bearer(), { paket: 'buro' });
    expect(response.status).toBe(403);
  });

  it('does not dress up an error it does not recognise', async () => {
    const s = await stubs();
    s['chooseTrialPlan']?.mockRejectedValue(new Error('connection reset'));
    await expect(patchPlan(deps, await bearer(), { paket: 'solo' })).rejects.toThrow('connection reset');
  });
});
