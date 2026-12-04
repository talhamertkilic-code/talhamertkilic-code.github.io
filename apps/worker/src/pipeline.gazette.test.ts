import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import type { Database } from '@mr/db';

/**
 * The Gazette pass, over a day it used to lose most of.
 *
 * 31 December 2025, recorded: the main issue, and six supplementary issues
 * announced at its foot - the third alone with twenty-eight import communiqués.
 * The old pass read the first five items of the main issue and nothing else,
 * ever: supplements were dropped with the tender notices, and items six onwards
 * waited for an index that would never change again.
 */

vi.mock('@mr/ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mr/ai')>();
  return {
    ...actual,
    createOpenAiClassifier: () => ({
      name: 'fake',
      classify: async () => ({
        classification: {
          audience: 'none', topics: [], urgency: 'info', effectiveFrom: null, confidence: 90, reasonTr: 't',
        },
        usage: { inputTokens: 1, outputTokens: 1 },
      }),
    }),
    createAnthropic: () => ({}),
  };
});

const { runResmiGazete, shiftIsoDate, planBReason, gazetteIndexDate } = await import('./pipeline.js');
type Deps = Parameters<typeof runResmiGazete>[0];

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '../../../packages/sources/fixtures/resmi-gazete');
const MAIN = readFileSync(join(FIXTURES, 'fihrist-2025-12-31.html'), 'utf8');
const THIRD = readFileSync(join(FIXTURES, 'fihrist-2025-12-31-mukerrer-3.html'), 'utf8');

const RG = 'https://www.resmigazete.gov.tr';
const SOURCE_ID = '77777777-7777-4777-8777-777777777777';
const DAY = '2025-12-31';
const mainUrl = `${RG}/fihrist?tarih=${DAY}`;
const supplementUrl = (n: number) => `${RG}/fihrist?tarih=${DAY}&mukerrer=${n}`;

/** A real index with nothing on it: the heading is what makes it one. */
const emptyIssue = (title: string) =>
  `<html><body><div class="preview-title">${title}</div><div id="html-content"></div></body></html>`;

/* ------------------------------ the database ----------------------------- */

interface State {
  fingerprints: Map<string, { hash: string | null; unread: boolean; stale?: boolean }>;
  documents: Set<string>;
  /** source_url -> published_at, as written. */
  publishedAt: Map<string, string | null>;
  /** source_url -> retrieved_via, as written. */
  retrievedVia?: Map<string, string>;
  /** Alerts raised, by dedupe key: severity and message. */
  alerts?: Map<string, { severity: string; message: string }>;
  /** Dedupe keys a pass closed. */
  resolved?: string[];
  /** The plan the pass recorded on its crawl run. */
  planUsed?: string;
}

function fakeDb(state: State): Database {
  const dialect = new PgDialect();
  const execute = vi.fn(async (query: SQL) => {
    const { sql: text, params } = dialect.sqlToQuery(query);
    const p = params as unknown[];

    if (text.includes('from sources')) return [{ id: SOURCE_ID }];
    if (text.includes('insert into crawl_runs')) return [{ id: 'run-1' }];
    if (text.includes('acquire_domain_lease')) return [{ ok: true }];

    if (text.includes('select etag, last_modified, content_hash')) {
      const f = state.fingerprints.get(p[1] as string);
      return f ? [{ etag: null, last_modified: null, content_hash: f.hash }] : [];
    }
    if (text.includes('select unread_items as unread')) {
      const f = state.fingerprints.get(p[1] as string);
      return f ? [{ unread: f.unread }] : [];
    }
    if (text.includes('as stale')) {
      const f = state.fingerprints.get(p[2] as string);
      return f ? [{ stale: f.stale === true }] : [];
    }
    if (text.includes('select url from index_fingerprints')) {
      return [...state.fingerprints.entries()].filter(([, f]) => f.unread).map(([url]) => ({ url }));
    }
    if (text.includes('app.record_index_check')) {
      const url = p[1] as string;
      if (p[2] === 'error') return [];
      const before = state.fingerprints.get(url) ?? { hash: null, unread: false };
      state.fingerprints.set(url, { ...before, hash: (p[5] as string | undefined) ?? before.hash, stale: false });
      return [];
    }
    if (text.includes('update index_fingerprints set unread_items')) {
      const f = state.fingerprints.get(p[2] as string);
      if (f) f.unread = p[0] as boolean;
      return [];
    }
    if (text.includes('select id from documents where source_url')) {
      return state.documents.has(p[0] as string) ? [{ id: `doc:${p[0]}` }] : [];
    }
    if (text.includes('insert into documents')) {
      state.documents.add(p[1] as string);
      state.publishedAt.set(p[1] as string, p[5] as string | null);
      state.retrievedVia?.set(p[1] as string, p[6] as string);
      return [{ id: `doc:${p[1]}` }];
    }
    if (text.includes('app.raise_alert')) {
      state.alerts?.set(p[0] as string, { severity: p[1] as string, message: p[2] as string });
      return [{ id: `alert:${p[0]}` }];
    }
    if (text.includes('update operator_alerts')) {
      state.resolved?.push(...(p.slice(1) as string[]));
      return [];
    }
    if (text.includes('plan_used =')) {
      state.planUsed = p[0] as string;
      return [];
    }
    if (text.includes('from fetch_attempts')) {
      return text.includes('group by url') ? [] : [{ failures: 0, permanent: 0, last_kind: null }];
    }
    return [];
  });
  return { execute } as unknown as Database;
}

/* ------------------------------- the server ------------------------------ */

/** A page, or the status the host answers for it. */
type Pages = Record<string, string | Buffer | number>;

function server(requested: string[], pages: Pages): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    requested.push(url);
    if (url.endsWith('/robots.txt')) return new Response('', { status: 404 });
    const page = pages[url];
    if (typeof page === 'number') return new Response('hata', { status: page });
    if (page !== undefined) {
      return new Response(page, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
    // Every item: a server having a bad day. What matters here is which items
    // the pass asks for, and what it leaves for the next one.
    return new Response('unavailable', { status: 503 });
  }) as unknown as typeof fetch;
}

const PAGES: Record<string, string> = {
  [mainUrl]: MAIN,
  [supplementUrl(1)]: emptyIssue('31 Aralık 2025 Tarihli ve 33124 Sayılı Resmî Gazete (Mükerrer)'),
  [supplementUrl(2)]: emptyIssue('31 Aralık 2025 Tarihli ve 33124 Sayılı Resmî Gazete (2. Mükerrer)'),
  [supplementUrl(3)]: THIRD,
  [supplementUrl(4)]: emptyIssue('31 Aralık 2025 Tarihli ve 33124 Sayılı Resmî Gazete (4. Mükerrer)'),
  [supplementUrl(5)]: emptyIssue('31 Aralık 2025 Tarihli ve 33124 Sayılı Resmî Gazete (5. Mükerrer)'),
  [supplementUrl(6)]: emptyIssue('31 Aralık 2025 Tarihli ve 33124 Sayılı Resmî Gazete (6. Mükerrer)'),
};

function deps(state: State, requested: string[], pages: Pages = PAGES): Deps {
  return {
    db: fakeDb(state),
    identity: { contactEmail: 'a@b.com', infoUrl: 'https://x/crawler' },
    anthropicKey: '',
    openaiKey: '',
    summaryModel: 'm',
    classifyModel: 'm',
    minDelayMs: 0,
    dailyBudget: 100,
    workerId: 'test',
    log: () => {},
    fetchImpl: server(requested, pages),
  };
}

const newState = (): State => ({ fingerprints: new Map(), documents: new Set(), publishedAt: new Map() });
const isIndex = (url: string) => url.includes('/fihrist?');
/** Plan B's index lives under /eskiler/ too; it is an index, not an item. */
const isClassicIndex = (url: string) => /\/eskiler\/\d{4}\/\d{2}\/\d{8}(M\d+)?\.htm$/.test(url);
const isItem = (url: string) => url.includes('/eskiler/') && !isClassicIndex(url);

beforeEach(() => vi.clearAllMocks());

describe('a day with supplementary issues', () => {
  it('reads every supplement the day announces, the day it announces them', async () => {
    const requested: string[] = [];
    const result = await runResmiGazete(deps(newState(), requested), DAY, { maxItems: 8 });

    expect(requested.filter(isIndex)).toEqual([mainUrl, 1, 2, 3, 4, 5, 6].map((u) => (typeof u === 'number' ? supplementUrl(u) : u)));
    expect(result.indexesRead).toHaveLength(7);
  });

  it('takes the cap from the top and leaves the rest marked for the next pass', async () => {
    const state = newState();
    const requested: string[] = [];
    const result = await runResmiGazete(deps(state, requested), DAY, { maxItems: 8 });

    // Eight requests for items, starting with the main issue's first - the two
    // laws in its legislative section.
    const items = requested.filter(isItem);
    expect(items).toHaveLength(8);
    expect(items.slice(0, 3)).toEqual([
      `${RG}/eskiler/2025/12/20251231-29.pdf`,
      `${RG}/eskiler/2025/12/20251231-30.pdf`,
      `${RG}/eskiler/2025/12/20251231-1.htm`,
    ]);

    // Everything else is waiting, and both indexes that hold it say so.
    expect(result.leftForNextPass).toBe(result.itemsAfterStructuralFilter);
    expect(state.fingerprints.get(mainUrl)?.unread).toBe(true);
    expect(state.fingerprints.get(supplementUrl(3))?.unread).toBe(true);
    // A supplement with nothing on it is settled at once and not asked again.
    expect(state.fingerprints.get(supplementUrl(1))?.unread).toBe(false);
  });

  it('comes back for the waiting items although no index has changed', async () => {
    const state = newState();
    await runResmiGazete(deps(state, []), DAY, { maxItems: 8 });

    // Pretend the main issue's items were read in the meantime.
    for (let n = 1; n <= 40; n += 1) {
      state.documents.add(`${RG}/eskiler/2025/12/20251231-${n}.htm`);
      state.documents.add(`${RG}/eskiler/2025/12/20251231-${n}.pdf`);
    }

    const requested: string[] = [];
    const second = await runResmiGazete(deps(state, requested), DAY, { maxItems: 8 });

    // Same hashes as before, and read anyway because items are waiting. The
    // empty supplements are settled and cost nothing now.
    expect(requested.filter(isIndex)).toEqual([mainUrl, supplementUrl(3)]);
    // The main issue has nothing left; the supplement's items are what is taken.
    expect(requested.filter(isItem)[0]).toBe(`${RG}/eskiler/2025/12/20251231M3-1.pdf`);
    expect(state.fingerprints.get(mainUrl)?.unread).toBe(false);
    expect(state.fingerprints.get(supplementUrl(3))?.unread).toBe(true);
    expect(second.itemsAlreadyRead).toBeGreaterThan(0);
  });

});

describe('the backlog', () => {
  it('reads an earlier day’s unfinished issue, and dates its items by that issue', async () => {
    // Two days later the 31 December issue still has unread items. They are
    // read now, and dated 31 December: a deadline counted from the day we
    // happened to read the item would be wrong.
    const state = newState();
    state.fingerprints.set(mainUrl, { hash: 'as read on the day', unread: true });
    // The two laws were read on the day; the first regulation is what waits.
    state.documents.add(`${RG}/eskiler/2025/12/20251231-29.pdf`);
    state.documents.add(`${RG}/eskiler/2025/12/20251231-30.pdf`);
    const today = '2026-01-02';
    const todayUrl = `${RG}/fihrist?tarih=${today}`;
    const firstItem = `${RG}/eskiler/2025/12/20251231-1.htm`;

    const requested: string[] = [];
    const pages = {
      ...PAGES,
      [todayUrl]: emptyIssue('02 Ocak 2026 Tarihli ve 33126 Sayılı Resmî Gazete'),
      // A real item page, Windows-1254 bytes and all.
      [firstItem]: readFileSync(join(FIXTURES, 'item-20260904-1.htm')),
    };
    await runResmiGazete(deps(state, requested, pages), today, { maxItems: 1 });

    expect(requested.filter(isIndex)).toEqual([todayUrl, mainUrl]);
    expect(requested.filter(isItem)).toEqual([firstItem]);
    expect(state.publishedAt.get(firstItem)).toBe(new Date('2025-12-31T00:00:00+03:00').toISOString());
  });

  it('lets an issue go after a week', async () => {
    const state = newState();
    state.fingerprints.set(mainUrl, { hash: 'old', unread: true });
    const today = '2026-01-09';
    const todayUrl = `${RG}/fihrist?tarih=${today}`;

    const requested: string[] = [];
    await runResmiGazete(
      deps(state, requested, { [todayUrl]: emptyIssue('09 Ocak 2026 Tarihli ve 33131 Sayılı Resmî Gazete') }),
      today,
      { maxItems: 1 },
    );
    expect(requested.filter(isIndex)).toEqual([todayUrl]);
  });
});

describe('yesterday, one last time', () => {
  it('reads yesterday’s index again after midnight, and the supplement it announced late', async () => {
    const state = newState();
    const today = '2026-01-01';
    const todayUrl = `${RG}/fihrist?tarih=${today}`;
    // Yesterday was read last before midnight; since then a supplement was added.
    state.fingerprints.set(mainUrl, { hash: 'the evening version', unread: false, stale: true });

    const requested: string[] = [];
    const pages = {
      ...PAGES,
      [todayUrl]: emptyIssue('01 Ocak 2026 Tarihli ve 33125 Sayılı Resmî Gazete'),
    };
    const result = await runResmiGazete(deps(state, requested, pages), today, { maxItems: 2 });

    expect(requested.filter(isIndex).slice(0, 3)).toEqual([todayUrl, mainUrl, supplementUrl(1)]);
    expect(result.indexesRead).toContain(supplementUrl(3));
  });

  it('does not reach back on a day it was never reading', async () => {
    const requested: string[] = [];
    const today = '2026-01-01';
    const todayUrl = `${RG}/fihrist?tarih=${today}`;
    await runResmiGazete(
      deps(newState(), requested, { [todayUrl]: emptyIssue('01 Ocak 2026 Tarihli ve 33125 Sayılı Resmî Gazete') }),
      today,
      { maxItems: 2 },
    );
    expect(requested.filter(isIndex)).toEqual([todayUrl]);
  });
});

describe('plan B: the classic daily index', () => {
  const SEPT = '2026-09-04';
  const septA = `${RG}/fihrist?tarih=${SEPT}`;
  const septB = `${RG}/eskiler/2026/09/20260904.htm`;
  const classicSept = readFileSync(join(FIXTURES, 'eskiler-2026-09-04.htm'));
  const redesign = readFileSync(join(FIXTURES, 'fihrist-yeniden-tasarim.html'), 'utf8');
  const firstItem = `${RG}/eskiler/2026/09/20260904-1.htm`;

  const watched = (): State => ({
    ...newState(),
    retrievedVia: new Map(),
    alerts: new Map(),
    resolved: [],
  });

  it('reads the day from the archive when /fihrist answers with a server error', async () => {
    const state = watched();
    const requested: string[] = [];
    const result = await runResmiGazete(
      deps(state, requested, {
        [septA]: 500,
        [septB]: classicSept,
        [firstItem]: readFileSync(join(FIXTURES, 'item-20260904-1.htm')),
      }),
      SEPT,
      { maxItems: 1 },
    );

    // One request each, A then B, and the items are the ones plan A would take.
    expect(requested.filter((u) => isIndex(u) || isClassicIndex(u))).toEqual([septA, septB]);
    expect(requested.filter(isItem)).toEqual([firstItem]);
    expect(result.indexesRead).toEqual([septB]);
    expect(result.issueNumber).toBe(33360);
    expect(state.planUsed).toBe('b');
    // The document says which route found it.
    expect(state.retrievedVia?.get(firstItem)).toBe('structured/b');
    // No data lost, so a digest line rather than a knock on the door; a 500
    // may heal by itself.
    expect(state.alerts?.get('resmi-gazete:degraded')?.severity).toBe('p3');
  });

  it('takes over from the recorded redesign that keeps the heading and lists nothing', async () => {
    const state = watched();
    const requested: string[] = [];
    const result = await runResmiGazete(deps(state, requested, { [septA]: redesign, [septB]: classicSept }), SEPT, {
      maxItems: 1,
    });

    expect(result.itemsInIndex).toBe(7);
    expect(state.planUsed).toBe('b');
    // A parser that has started returning nothing does not heal by itself: now,
    // not tomorrow morning.
    const alert = state.alerts?.get('resmi-gazete:empty_parse');
    expect(alert?.severity).toBe('p2');
    expect(alert?.message).toContain('B planı');
    // And the old "read but empty" alert is not raised: the day was read.
    expect(state.alerts?.has('resmi-gazete:empty-index')).toBe(false);
  });

  it.each([
    [403, 'a refusal'],
    [429, 'a rate limit'],
    [503, 'a server asking us to slow down'],
  ])('does not go round %s (%s) by another path', async (status) => {
    const state = watched();
    const requested: string[] = [];
    await expect(
      runResmiGazete(deps(state, requested, { [septA]: status, [septB]: classicSept }), SEPT, { maxItems: 1 }),
    ).rejects.toThrow();
    expect(requested).not.toContain(septB);
  });

  it('says a refusal out loud at once', async () => {
    const state = watched();
    await runResmiGazete(deps(state, [], { [septA]: 403 }), SEPT, { maxItems: 1 }).catch(() => {});
    expect(state.alerts?.get('resmi-gazete:forbidden')?.severity).toBe('p2');
  });

  it('wakes somebody when both routes are broken', async () => {
    const state = watched();
    const requested: string[] = [];
    await expect(
      runResmiGazete(deps(state, requested, { [septA]: 500, [septB]: 404 }), SEPT, { maxItems: 1 }),
    ).rejects.toThrow();
    expect(requested.filter((u) => isIndex(u) || isClassicIndex(u))).toEqual([septA, septB]);
    const alert = state.alerts?.get('resmi-gazete:exhausted');
    expect(alert?.severity).toBe('p1');
    expect(alert?.message).toContain('not_found');
  });

  it('follows the day’s supplements on the route it is on', async () => {
    const state = watched();
    const requested: string[] = [];
    const decB = `${RG}/eskiler/2025/12/20251231.htm`;
    await runResmiGazete(
      deps(state, requested, {
        [mainUrl]: 500,
        [decB]: readFileSync(join(FIXTURES, 'eskiler-2025-12-31.htm')),
        [`${RG}/eskiler/2025/12/20251231M3.htm`]: readFileSync(join(FIXTURES, 'eskiler-2025-12-31-mukerrer-3.htm')),
      }),
      DAY,
      { maxItems: 8 },
    );
    // Plan A's supplement indexes are never asked for on a plan B day.
    expect(requested.some((u) => u.includes('mukerrer='))).toBe(false);
    expect(requested.filter(isClassicIndex)).toEqual([
      decB,
      ...[1, 2, 3, 4, 5, 6].map((n) => `${RG}/eskiler/2025/12/20251231M${n}.htm`),
    ]);
  });

  it('closes the route alerts when plan A reads an issue again', async () => {
    const state = watched();
    await runResmiGazete(deps(state, [], PAGES), DAY, { maxItems: 1 });
    expect(state.planUsed).toBe('a');
    expect(state.resolved).toEqual(
      expect.arrayContaining(['resmi-gazete:degraded', 'resmi-gazete:empty_parse', 'resmi-gazete:exhausted']),
    );
  });

  it('keeps an issue it found on plan B in the backlog, dated by the issue', () => {
    expect(gazetteIndexDate(septB)).toBe(SEPT);
    expect(gazetteIndexDate(`${RG}/eskiler/2025/12/20251231M3.htm`)).toBe(DAY);
    expect(gazetteIndexDate(septA)).toBe(SEPT);
    expect(gazetteIndexDate(firstItem)).toBeNull();
  });

  it('only calls the page broken for what a page can be', () => {
    expect(planBReason({ ok: false, reason: 'fetch', kind: 'server_error' })).toBe('server_error');
    expect(planBReason({ ok: false, reason: 'fetch', kind: 'not_found' })).toBe('not_found');
    expect(planBReason({ ok: false, reason: 'empty_parse' })).toBe('empty_parse');
    for (const kind of ['forbidden', 'rate_limited', 'timeout', 'connection'] as const) {
      expect(planBReason({ ok: false, reason: 'fetch', kind })).toBeNull();
    }
    expect(planBReason({ ok: false, reason: 'politeness' })).toBeNull();
    expect(planBReason({ ok: false, reason: 'robots_excluded' })).toBeNull();
    expect(planBReason({ ok: true, unchanged: true })).toBeNull();
  });
});

describe('the calendar', () => {
  it('moves across months and years', () => {
    expect(shiftIsoDate('2026-01-01', -1)).toBe('2025-12-31');
    expect(shiftIsoDate('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftIsoDate('2025-12-31', 7)).toBe('2026-01-07');
  });
});
