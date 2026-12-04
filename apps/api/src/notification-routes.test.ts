import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPasswordAuthProvider, issueAccessToken } from '@mr/core';
import type { Database } from '@mr/db';
import {
  getNotificationSettings,
  patchNotificationSettings,
  type NotificationDeps,
} from './notification-routes.js';

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    resolveMembership: vi.fn(),
    getNotificationPreference: vi.fn(),
    setNotificationPreference: vi.fn(),
  };
});

type Mock = ReturnType<typeof vi.fn>;

async function stubs(): Promise<{
  resolveMembership: Mock;
  getNotificationPreference: Mock;
  setNotificationPreference: Mock;
}> {
  return (await import('@mr/db')) as unknown as {
    resolveMembership: Mock;
    getNotificationPreference: Mock;
    setNotificationPreference: Mock;
  };
}

/** The `sub` claim is `users.id` now, so it has to look like one. */
const SUBJECT = '33333333-3333-4333-8333-333333333333';
const secret = 'a-long-enough-secret-for-the-notification-route-tests';
const ORG = '11111111-1111-4111-8111-111111111111';

function deps(over: Partial<NotificationDeps> = {}): NotificationDeps {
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

const assistant = {
  userId: 'u1',
  orgId: ORG,
  role: 'assistant' as const,
  username: 'asistan', planKey: 'buro', subscriptionStatus: 'active', periodEnd: null, subscriptionLive: true, pendingLegal: [], passwordUpdatedAt: new Date(0) };

const daily = {
  cadence: 'daily' as const,
  dailyHourLocal: 8,
  criticalImmediately: true,
  lastNotifiedAt: new Date('2026-09-08T05:00:00Z'),
};

beforeEach(() => vi.clearAllMocks());

describe('reading the settings the notification email links to', () => {
  it('answers, which is the whole reason it exists', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(assistant);
    s.getNotificationPreference.mockResolvedValue(daily);

    const response = await getNotificationSettings(deps(), await bearer());

    expect(response.status).toBe(200);
    expect(JSON.parse(response.body as string)).toMatchObject({
      siklik: 'daily',
      gunlukSaat: 8,
      kritikHemen: true,
    });
  });

  it('refuses an unauthenticated caller', async () => {
    await expect(getNotificationSettings(deps(), undefined)).rejects.toThrow();
  });

  /**
   * A member with no row is told nothing by app.due_notifications, so the honest
   * answer is "off". Returning the column defaults would show "daily, 08:00" to
   * somebody who is in fact receiving nothing - a plausible screen hiding a
   * failure, which is worse than an ugly one that is true.
   */
  it('says notifications are off when there is no preference row', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(assistant);
    s.getNotificationPreference.mockResolvedValue(null);

    const body = JSON.parse((await getNotificationSettings(deps(), await bearer())).body as string);

    expect(body.siklik).toBe('off');
    expect(body.kritikHemen).toBe(false);
    expect(body.notTr).toContain('bulunamadı');
  });

  /** The promise the KVKK notice makes, restated where the member can see it. */
  it('states that the email carries counts rather than content', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(assistant);
    s.getNotificationPreference.mockResolvedValue(daily);

    const body = JSON.parse((await getNotificationSettings(deps(), await bearer())).body as string);

    expect(body.notTr).toContain('yalnızca kaç taslağın beklediğini');
  });
});

describe('changing them', () => {
  it('turns notifications off', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(assistant);
    s.setNotificationPreference.mockResolvedValue({ ...daily, cadence: 'off' });

    const response = await patchNotificationSettings(deps(), await bearer(), { siklik: 'off' });

    expect(response.status).toBe(200);
    expect(s.setNotificationPreference).toHaveBeenCalledWith({}, ORG, 'u1', { cadence: 'off' });
  });

  it('takes an address with stray spaces, and an empty one as removal', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(assistant);
    s.setNotificationPreference.mockResolvedValue({ ...daily, notifyEmail: 'avukat@buro.example' });

    const saved = await patchNotificationSettings(deps(), await bearer(), { bildirimAdresi: '  avukat@buro.example ' });
    expect(saved.status).toBe(200);
    expect(s.setNotificationPreference).toHaveBeenLastCalledWith({}, ORG, 'u1', { notifyEmail: 'avukat@buro.example' });

    await patchNotificationSettings(deps(), await bearer(), { bildirimAdresi: '   ' });
    expect(s.setNotificationPreference).toHaveBeenLastCalledWith({}, ORG, 'u1', { notifyEmail: '' });

    const refused = await patchNotificationSettings(deps(), await bearer(), { bildirimAdresi: 'adres-degil' });
    expect(refused.status).toBe(400);
  });

  /**
   * A settings screen sends the toggle the reader touched. Filling in the other
   * two from whatever the form happened to hold would let opening the page and
   * changing one field silently reset the other two.
   */
  it('leaves out fields the caller did not send', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(assistant);
    s.setNotificationPreference.mockResolvedValue({ ...daily, dailyHourLocal: 18 });

    await patchNotificationSettings(deps(), await bearer(), { gunlukSaat: 18 });

    expect(s.setNotificationPreference).toHaveBeenCalledWith({}, ORG, 'u1', { dailyHourLocal: 18 });
  });

  it('rejects an hour outside the day rather than storing it', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(assistant);

    const response = await patchNotificationSettings(deps(), await bearer(), { gunlukSaat: 24 });

    expect(response.status).toBe(400);
    expect(s.setNotificationPreference).not.toHaveBeenCalled();
  });

  it('rejects a cadence that is not one of the three', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(assistant);

    const response = await patchNotificationSettings(deps(), await bearer(), { siklik: 'hourly' });

    expect(response.status).toBe(400);
    expect(s.setNotificationPreference).not.toHaveBeenCalled();
  });

  /**
   * `.strict()`, so a typo is refused rather than accepted and ignored. A caller
   * that sends `kritik` instead of `kritikHemen` and gets 200 back believes it
   * changed something.
   */
  it('refuses a field it does not know', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(assistant);

    const response = await patchNotificationSettings(deps(), await bearer(), { kritik: true });

    expect(response.status).toBe(400);
    expect(s.setNotificationPreference).not.toHaveBeenCalled();
  });

  it('refuses an empty body rather than reporting a change it did not make', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(assistant);

    expect((await patchNotificationSettings(deps(), await bearer(), {})).status).toBe(400);
    expect(s.setNotificationPreference).not.toHaveBeenCalled();
  });

  /**
   * No role gate, deliberately. The preference belongs to whoever receives the
   * mail; there is no version of this where a partner decides what lands in an
   * associate's inbox.
   */
  it('lets an assistant manage their own notifications', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(assistant);
    s.setNotificationPreference.mockResolvedValue(daily);

    const response = await patchNotificationSettings(deps(), await bearer(), { kritikHemen: true });

    expect(response.status).toBe(200);
  });

  /** Identifiers, never the address: a log line has a different retention rule. */
  it('logs the change without the address of the member it concerns', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(assistant);
    s.setNotificationPreference.mockResolvedValue(daily);
    const logged: Record<string, unknown>[] = [];

    await patchNotificationSettings(deps({ log: (e) => logged.push(e) }), await bearer(), {
      siklik: 'daily',
    });

    expect(JSON.stringify(logged)).not.toContain('@');
    expect(logged[0]).toMatchObject({ event: 'notification_preference_changed', orgId: ORG });
  });
});
