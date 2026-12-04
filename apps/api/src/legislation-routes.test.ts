import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPasswordAuthProvider, issueAccessToken } from '@mr/core';
import type { Database } from '@mr/db';
import {
  getLegislationUpdates,
  istanbulToday,
  type LegislationDeps,
} from './legislation-routes.js';

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    resolveMembership: vi.fn(),
    legislationUpdatesBetween: vi.fn(),
  };
});

type Mock = ReturnType<typeof vi.fn>;

async function stubs(): Promise<{ resolveMembership: Mock; legislationUpdatesBetween: Mock }> {
  return (await import('@mr/db')) as unknown as {
    resolveMembership: Mock;
    legislationUpdatesBetween: Mock;
  };
}

/** The `sub` claim is `users.id` now, so it has to look like one. */
const SUBJECT = '33333333-3333-4333-8333-333333333333';
const secret = 'a-long-enough-secret-for-the-legislation-route-tests';
const ORG = '11111111-1111-4111-8111-111111111111';

function deps(over: Partial<LegislationDeps> = {}): LegislationDeps {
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

const solo = { userId: 'u1', orgId: ORG, role: 'lawyer' as const, username: 'avukat', planKey: 'buro', subscriptionStatus: 'active', periodEnd: null, subscriptionLive: true, pendingLegal: [], passwordUpdatedAt: new Date(0) };

/**
 * The row the whole source exists for: a communiqué first published in 2013,
 * amended today. The Gazette index for today names only the amending instrument.
 */
const sut = {
  id: 'r1',
  mevzuatNo: 17229,
  mevzuatTur: 9,
  tertip: 5,
  title: 'SOSYAL GÜVENLİK KURUMU SAĞLIK UYGULAMA TEBLİĞİ',
  typeLabel: 'Tebliğler',
  url: 'https://www.mevzuat.gov.tr/mevzuat?MevzuatNo=17229&MevzuatTur=9&MevzuatTertip=5',
  isPdf: false,
  originalGazetteDate: '2013-03-24',
  originalGazetteIssue: 28597,
  updatedOn: '2026-09-08',
  observedAt: new Date('2026-09-08T10:00:00Z'),
  watched: false,
};

const karar = { ...sut, id: 'r2', mevzuatNo: 11782, title: 'KARAR', updatedOn: '2026-09-09' };

const query = (s = ''): URLSearchParams => new URLSearchParams(s);
const at = (iso: string) => () => new Date(iso);

beforeEach(() => vi.clearAllMocks());

describe('what changed', () => {
  it('defaults to today in Istanbul, which is the day an institution means', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(solo);
    s.legislationUpdatesBetween.mockResolvedValue([]);

    // 21:30 UTC is already the next day in Istanbul.
    await getLegislationUpdates(deps(), await bearer(), query(), at('2026-09-08T21:30:00Z'));

    // The firm comes with the call now: each row says whether the firm follows
    // that law, which is read from its own watch list.
    expect(s.legislationUpdatesBetween).toHaveBeenCalledWith({}, '2026-09-09', '2026-09-09', 500, ORG);
  });

  it('groups by day, so "what happened while I was away" reads as days', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(solo);
    s.legislationUpdatesBetween.mockResolvedValue([karar, sut]);

    const response = await getLegislationUpdates(
      deps(),
      await bearer(),
      query('tarih=2026-09-09&gun=3'),
    );
    const body = JSON.parse(response.body as string);

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ baslangic: '2026-09-07', bitis: '2026-09-09', toplam: 2 });
    expect(body.gunler.map((d: { gun: string }) => d.gun)).toEqual(['2026-09-09', '2026-09-08']);
  });

  /**
   * The trap the whole source turns on. The printed Gazette reference belongs to
   * the instrument's first publication, so a field called `tarih` would be read
   * as the change date and would date this communiqué to 2013.
   */
  it('names the Gazette reference as the first publication, not the change', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(solo);
    s.legislationUpdatesBetween.mockResolvedValue([sut]);

    const body = JSON.parse(
      (await getLegislationUpdates(deps(), await bearer(), query('tarih=2026-09-08')))
        .body as string,
    );
    const item = body.gunler[0].mevzuat[0];

    expect(item.ilkYayimTarihi).toBe('2013-03-24');
    expect(item.guncellendigiGun).toBe('2026-09-08');
    expect(item).not.toHaveProperty('tarih');
  });

  it('carries a citable link to the consolidated text', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(solo);
    s.legislationUpdatesBetween.mockResolvedValue([sut]);

    const body = JSON.parse(
      (await getLegislationUpdates(deps(), await bearer(), query())).body as string,
    );

    expect(body.gunler[0].mevzuat[0].baglanti).toContain('mevzuat.gov.tr');
  });
});

describe('what it refuses', () => {
  it('refuses an unauthenticated caller', async () => {
    await expect(getLegislationUpdates(deps(), undefined, query())).rejects.toThrow();
  });

  it('refuses a date that is not a date', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(solo);

    const response = await getLegislationUpdates(deps(), await bearer(), query('tarih=dun'));

    expect(response.status).toBe(400);
    expect(s.legislationUpdatesBetween).not.toHaveBeenCalled();
  });

  /**
   * An uncapped day count is a way to ask for the whole table through a URL. No
   * screen needs more than a month, so the cap is a refusal rather than a silent
   * clamp: a caller asking for a year should be told it did not happen.
   */
  it('refuses a window wider than a month', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(solo);

    const response = await getLegislationUpdates(deps(), await bearer(), query('gun=365'));

    expect(response.status).toBe(400);
    expect(s.legislationUpdatesBetween).not.toHaveBeenCalled();
  });

  it('refuses a day count of zero rather than returning an empty window', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(solo);

    expect((await getLegislationUpdates(deps(), await bearer(), query('gun=0'))).status).toBe(400);
  });

  /**
   * The other half of the watch list's promise. Until 2026-09-19 this screen
   * was a date-ordered list with no idea what the firm follows, so "did
   * anything I watch change today" meant reading a hundred rows by eye.
   */
  it('marks the laws the firm follows, and can show only those', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(solo);
    s.legislationUpdatesBetween.mockResolvedValue([
      { ...sut, watched: true },
      { ...karar, watched: false },
    ]);

    const all = JSON.parse((await getLegislationUpdates(deps(), await bearer(), query('gun=2'))).body);
    expect(all.takipEttiginiz).toBe(1);
    expect(all.gunler.flatMap((d: { mevzuat: { takipte: boolean }[] }) => d.mevzuat).map((m: { takipte: boolean }) => m.takipte))
      .toEqual([true, false]);

    const only = JSON.parse((await getLegislationUpdates(deps(), await bearer(), query('gun=2&takip=1'))).body);
    expect(only.toplam).toBe(1);
    // The count is the whole range's answer either way, not the filtered one.
    expect(only.takipEttiginiz).toBe(1);
    expect(only.gunler.flatMap((d: { mevzuat: { mevzuatNo: number }[] }) => d.mevzuat).map((m: { mevzuatNo: number }) => m.mevzuatNo))
      .toEqual([sut.mevzuatNo]);
  });

  it('refuses a takip value that is not 0 or 1', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(solo);
    expect((await getLegislationUpdates(deps(), await bearer(), query('takip=evet'))).status).toBe(400);
  });

  it('never caches, since a panel showing yesterday would be wrong quietly', async () => {
    const s = await stubs();
    s.resolveMembership.mockResolvedValue(solo);
    s.legislationUpdatesBetween.mockResolvedValue([]);

    const response = await getLegislationUpdates(deps(), await bearer(), query());

    expect(response.headers?.['Cache-Control']).toContain('no-store');
  });
});

describe('istanbulToday', () => {
  it('rolls over before UTC does', () => {
    expect(istanbulToday(new Date('2026-09-08T20:59:00Z'))).toBe('2026-09-08');
    expect(istanbulToday(new Date('2026-09-08T21:01:00Z'))).toBe('2026-09-09');
  });
});
