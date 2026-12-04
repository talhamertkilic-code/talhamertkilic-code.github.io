import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthProvider } from '@mr/core';
import type { Database } from '@mr/db';
import { deleteCalendarFeed, getCalendar, getCalendarIcs, postCalendarFeed } from './calendar-routes.js';

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    resolveMembership: vi.fn(),
    listCalendar: vi.fn(),
    hasCalendarFeed: vi.fn(),
    setCalendarFeed: vi.fn(),
    removeCalendarFeed: vi.fn(),
    calendarFeedItems: vi.fn(),
  };
});

type Mock = ReturnType<typeof vi.fn>;
const stubs = async () => (await import('@mr/db')) as unknown as Record<string, Mock>;

const ORG = '11111111-1111-4111-8111-111111111111';
const auth: AuthProvider = {
  name: 'test',
  verify: async () => ({ subject: '22222222-2222-4222-8222-222222222222', username: 'avukat', expiresAt: new Date(Date.now() + 3_600_000), issuedAt: new Date() }),
};
const logs: Record<string, unknown>[] = [];
const deps = {
  db: {} as Database,
  auth,
  publicBaseUrl: 'https://mevzudar.test',
  log: (event: Record<string, unknown>) => logs.push(event),
  // 23:30 UTC on 13 September is already the 14th in Istanbul.
  now: () => new Date('2026-09-13T23:30:00Z'),
};
const bearer = 'Bearer t';

function member(role: 'owner' | 'lawyer' | 'assistant') {
  return {
    orgId: ORG,
    userId: '33333333-3333-4333-8333-333333333333',
    email: 'avukat@buro.example',
    role,
    planKey: 'buro',
    subscriptionStatus: 'active',
    periodEnd: null,
    subscriptionLive: true, pendingLegal: [], passwordUpdatedAt: new Date(0),
  };
}

beforeEach(async () => {
  vi.clearAllMocks();
  logs.length = 0;
  const s = await stubs();
  s['resolveMembership']?.mockResolvedValue(member('lawyer'));
  s['listCalendar']?.mockResolvedValue([
    {
      documentId: 'doc-1', kind: 'deadline', dueOn: '2027-07-01', basis: 'after_effective',
      quote: 'altı ay içinde', documentTitle: 'Yönetmelik', officialRef: 'RG 1', sourceNameTr: 'Resmî Gazete',
      subjectTr: 'Konu', draftId: 'draft-1', draftStatus: 'pending_review', urgency: 'high', recipientCount: 2,
    },
  ]);
  s['hasCalendarFeed']?.mockResolvedValue(null);
  s['setCalendarFeed']?.mockResolvedValue({ replaced: false });
  s['removeCalendarFeed']?.mockResolvedValue({ removed: true });
});

describe('the calendar in the panel', () => {
  it('defaults to the last month and the next thirteen, counted from today in Istanbul', async () => {
    const s = await stubs();
    const out = await getCalendar(deps, bearer, new URLSearchParams());
    expect(out.status).toBe(200);
    expect(s['listCalendar']).toHaveBeenCalledWith({}, ORG, { from: '2026-08-15', to: '2027-10-19' });
    const body = JSON.parse(out.body) as { takvim: { tur: string; hesaplandi: boolean }[]; bugun: string };
    expect(body.bugun).toBe('2026-09-14');
    expect(body.takvim[0]).toMatchObject({ tur: 'son_tarih', hesaplandi: true });
  });

  it('refuses a malformed, reversed or oversized range before the database', async () => {
    const s = await stubs();
    for (const query of [
      { baslangic: '14.09.2026' },
      { baslangic: '2026-02-30' },
      { baslangic: '2027-01-01', bitis: '2026-01-01' },
      { baslangic: '2020-01-01', bitis: '2030-01-01' },
    ]) {
      expect((await getCalendar(deps, bearer, new URLSearchParams(query))).status).toBe(400);
    }
    expect(s['listCalendar']).not.toHaveBeenCalled();
  });
});

describe('the subscription address', () => {
  it('shows the address once, keeps only its hash, and never logs it', async () => {
    const s = await stubs();
    const out = await postCalendarFeed(deps, bearer);
    const body = JSON.parse(out.body) as { adres: string; webcal: string };

    expect(out.status).toBe(201);
    const token = body.adres.split('/').at(-1) ?? '';
    expect(body.adres).toBe(`https://mevzudar.test/takvim/ics/${token}`);
    expect(body.webcal.startsWith('webcal://mevzudar.test/takvim/ics/')).toBe(true);
    expect(s['setCalendarFeed']).toHaveBeenCalledWith({}, ORG, expect.objectContaining({
      tokenHash: createHash('sha256').update(token, 'utf8').digest('hex'),
    }));
    expect(JSON.stringify(logs)).not.toContain(token);
  });

  it('is a lawyer’s or the owner’s to make or remove, not an assistant’s', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member('assistant'));
    await expect(postCalendarFeed(deps, bearer)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(deleteCalendarFeed(deps, bearer)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(s['setCalendarFeed']).not.toHaveBeenCalled();
  });
});

describe('what a calendar app fetches', () => {
  const token = 'A'.repeat(43);

  it('answers a malformed address without asking the database', async () => {
    const s = await stubs();
    expect((await getCalendarIcs(deps, 'kisa')).status).toBe(404);
    expect(s['calendarFeedItems']).not.toHaveBeenCalled();
  });

  it('answers an unknown or replaced address with a 404 the app shows as a sync error', async () => {
    const s = await stubs();
    s['calendarFeedItems']?.mockResolvedValue(null);
    expect((await getCalendarIcs(deps, token)).status).toBe(404);
  });

  it('serves the firm’s dates as a private calendar', async () => {
    const s = await stubs();
    s['calendarFeedItems']?.mockResolvedValue([
      {
        documentId: 'doc-1', kind: 'effective', dueOn: '2027-01-01', basis: 'explicit_date',
        quote: 'Bu Yönetmelik 1/1/2027 tarihinde yürürlüğe girer.', documentTitle: 'Yönetmelik',
        officialRef: null, sourceNameTr: 'Resmî Gazete', subjectTr: 'Konu', draftId: 'draft-1',
      },
    ]);
    const out = await getCalendarIcs(deps, token);
    expect(out.status).toBe(200);
    expect(out.contentType).toBe('text/calendar; charset=utf-8');
    expect(out.headers?.['Cache-Control']).toContain('private');
    expect(out.body).toContain('DTSTART;VALUE=DATE:20270101');
    expect(s['calendarFeedItems']).toHaveBeenCalledWith({}, createHash('sha256').update(token).digest('hex'), {
      from: '2026-06-16',
      to: '2028-09-13',
    });
  });
});
