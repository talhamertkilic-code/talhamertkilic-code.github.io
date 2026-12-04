import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import type { Database } from '@mr/db';
import type { AnnouncementItem } from '@mr/sources';

/**
 * An unchanged list is not a finished one.
 *
 * Measured 2026-09-13 on the live pass: the list's fingerprint was recorded when
 * it was read, before any of its items were, and a pass is capped. Six new
 * items, three read, and the next poll found the same hash and stopped - the
 * other three waited for the list to change again, which on a quiet list is
 * never. These tests drive whole passes against a fake server and a database
 * that remembers what the real one would, and follow the items to the end.
 */

const classify = vi.fn();

vi.mock('@mr/ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mr/ai')>();
  return {
    ...actual,
    createOpenAiClassifier: () => ({ name: 'fake', classify }),
    createAnthropic: () => ({}),
    summarise: () => {
      throw new Error('nothing in these tests is relevant enough to summarise');
    },
  };
});

const { runAnnouncementSource } = await import('./announcements.js');
type Spec = Parameters<typeof runAnnouncementSource>[1];
type Deps = Parameters<typeof runAnnouncementSource>[0];

const SOURCE_ID = '66666666-6666-4666-8666-666666666666';
const LIST_URL = 'https://kurum.example/duyurular';

/* ----------------------------- the database ----------------------------- */

interface Fingerprint {
  etag: string | null;
  hash: string | null;
  unread: boolean;
}

interface State {
  fingerprints: Map<string, Fingerprint>;
  /** source_url -> content hash */
  documents: Map<string, string>;
  /** What the ledger says about an item's failed requests. */
  failures: Map<string, { failures: number; permanent: number; last_kind: string | null }>;
}

function newState(): State {
  return { fingerprints: new Map(), documents: new Map(), failures: new Map() };
}

/**
 * The handful of questions a pass asks, answered from `state` - and the writes
 * it makes, applied to it - so a second pass sees what the first one left.
 */
function fakeDb(state: State, intercept: (text: string) => void = () => {}): Database {
  const dialect = new PgDialect();
  const execute = vi.fn(async (query: SQL) => {
    const { sql: text, params } = dialect.sqlToQuery(query);
    const p = params as unknown[];
    intercept(text);

    if (text.includes('from sources')) return [{ id: SOURCE_ID }];
    if (text.includes('insert into crawl_runs')) return [{ id: 'run-1' }];
    if (text.includes('acquire_domain_lease')) return [{ ok: true }];

    if (text.includes('select etag, last_modified, content_hash')) {
      const f = state.fingerprints.get(p[1] as string);
      return f ? [{ etag: f.etag, last_modified: null, content_hash: f.hash }] : [];
    }
    if (text.includes('select unread_items as unread')) {
      const f = state.fingerprints.get(p[1] as string);
      return f ? [{ unread: f.unread }] : [];
    }
    if (text.includes('app.record_index_check')) {
      const url = p[1] as string;
      const outcome = p[2] as string;
      if (outcome === 'error') return [];
      const before = state.fingerprints.get(url) ?? { etag: null, hash: null, unread: false };
      state.fingerprints.set(url, {
        ...before,
        etag: (p[3] as string | null) ?? before.etag,
        hash: (p[5] as string | null | undefined) ?? before.hash,
      });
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
    if (text.includes('select id from documents where content_hash')) {
      const hit = [...state.documents.entries()].find(([, hash]) => hash === p[0]);
      return hit ? [{ id: `doc:${hit[0]}` }] : [];
    }
    if (text.includes('insert into documents')) {
      state.documents.set(p[1] as string, p[8] as string);
      return [{ id: `doc:${p[1]}` }];
    }

    if (text.includes('from fetch_attempts')) {
      const url = p.find((v) => typeof v === 'string' && v.startsWith('http')) as string;
      return [state.failures.get(url) ?? { failures: 0, permanent: 0, last_kind: null }];
    }

    return [];
  });
  return { execute } as unknown as Database;
}

/* ------------------------------ the server ------------------------------ */

interface SeenRequest {
  url: string;
  ifNoneMatch: string | undefined;
}

/** One list page with an ETag, and a 404 for anything else that is asked for. */
function server(requests: SeenRequest[], etag = '"v1"'): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    requests.push({ url, ifNoneMatch: headers['If-None-Match'] });

    if (url.endsWith('/robots.txt')) return new Response('', { status: 404 });
    if (url === LIST_URL) {
      if (headers['If-None-Match'] === etag) return new Response(null, { status: 304, headers: { etag } });
      return new Response('<ul>the list</ul>', { status: 200, headers: { etag, 'content-type': 'text/html' } });
    }
    return new Response('not here', { status: 404 });
  }) as unknown as typeof fetch;
}

function deps(state: State, requests: SeenRequest[]): Deps {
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
    fetchImpl: server(requests),
  };
}

/* ------------------------------ the source ------------------------------ */

const BODY =
  'Bu duyuru, ilgili yönetmeliğin uygulanmasına ilişkin usul ve esasları açıklamaktadır. ' +
  'Başvurular elektronik ortamda alınacak ve süresi içinde yapılmayan başvurular ' +
  'değerlendirmeye alınmayacaktır. Ayrıntılar kurumun internet sayfasında yer almaktadır.';

/** Five items whose bodies came with the list, so reading one costs no request. */
function inlineItems(): AnnouncementItem[] {
  return [1, 2, 3, 4, 5].map((n) => ({
    title: `Duyuru ${n}`,
    url: `https://kurum.example/duyuru/${n}`,
    publishedAt: `2026-09-${String(10 + n).padStart(2, '0')}`,
    officialRef: null,
    unitTr: null,
    isPdf: false,
    inlineHtml: `<p>${BODY} (${n})</p>`,
  }));
}

function spec(items: () => AnnouncementItem[]): Spec {
  return {
    key: 'kurum',
    nameTr: 'Örnek Kurumu',
    indexes: [{ url: LIST_URL, labelTr: 'Duyurular' }],
    parse: () => items(),
    looksLikeIndex: () => true,
  };
}

const NOW = new Date('2026-09-16T10:00:00+03:00');
const irrelevant = {
  classification: {
    audience: 'none', topics: [], urgency: 'info', effectiveFrom: null, confidence: 90, reasonTr: 'test',
  },
  usage: { inputTokens: 1, outputTokens: 1 },
};

beforeEach(() => {
  vi.clearAllMocks();
  classify.mockResolvedValue(irrelevant);
});

/* -------------------------------- tests --------------------------------- */

describe('a list with more new items than one pass may read', () => {
  it('leaves the rest marked, and the next passes read them to the end', async () => {
    const state = newState();
    const requests: SeenRequest[] = [];
    const run = () => runAnnouncementSource(deps(state, requests), spec(inlineItems), { maxItems: 2, now: NOW });

    const first = await run();
    expect(first.leftForNextPass).toBe(3);
    expect(state.documents.size).toBe(2);
    expect(state.fingerprints.get(LIST_URL)?.unread).toBe(true);

    // The list has not changed. Before, this pass stopped at the fingerprint.
    const second = await run();
    expect(second.indexesUnchanged).toBe(0);
    expect(second.alreadyKnown).toBe(2);
    expect(second.leftForNextPass).toBe(1);
    expect(state.documents.size).toBe(4);

    const third = await run();
    expect(third.leftForNextPass).toBe(0);
    expect(state.documents.size).toBe(5);
    expect(state.fingerprints.get(LIST_URL)?.unread).toBe(false);

    // Finished: now an unchanged list really is the end of the pass.
    classify.mockClear();
    const fourth = await run();
    expect(fourth.indexesUnchanged).toBe(1);
    expect(classify).not.toHaveBeenCalled();
  });

  it('asks for the whole list while items are waiting, and conditionally after', async () => {
    const state = newState();
    const requests: SeenRequest[] = [];
    const run = () => runAnnouncementSource(deps(state, requests), spec(inlineItems), { maxItems: 3, now: NOW });

    await run(); // three read, two waiting
    await run(); // the rest: a full read, no validator - a 304 has no items in it
    await run(); // nothing waiting: conditional again, and answered 304

    const lists = requests.filter((r) => r.url === LIST_URL);
    expect(lists.map((r) => r.ifNoneMatch)).toEqual([undefined, undefined, '"v1"']);
    expect(state.documents.size).toBe(5);
  });

  it('counts only what is really waiting, not what is already stored', async () => {
    const state = newState();
    for (const item of inlineItems().slice(0, 4)) state.documents.set(item.url, `hash:${item.url}`);

    const result = await runAnnouncementSource(deps(state, []), spec(inlineItems), { maxItems: 1, now: NOW });
    expect(result.alreadyKnown).toBe(4);
    expect(result.leftForNextPass).toBe(0);
    expect(state.fingerprints.get(LIST_URL)?.unread).toBe(false);
  });
});

describe('an item that failed', () => {
  it('is read again when the classifier errored', async () => {
    const state = newState();
    classify.mockRejectedValueOnce(new Error('503 from the model provider'));

    const first = await runAnnouncementSource(deps(state, []), spec(inlineItems), { maxItems: 5, now: NOW });
    expect(first.leftForNextPass).toBe(1);
    expect(state.documents.size).toBe(4);
    expect(state.fingerprints.get(LIST_URL)?.unread).toBe(true);

    await runAnnouncementSource(deps(state, []), spec(inlineItems), { maxItems: 5, now: NOW });
    expect(state.documents.size).toBe(5);
    expect(state.fingerprints.get(LIST_URL)?.unread).toBe(false);
  });

  const fetchedItem = (): AnnouncementItem[] => [
    {
      title: 'Kararın tam metni',
      url: 'https://kurum.example/karar/7',
      publishedAt: '2026-09-15',
      officialRef: null,
      unitTr: null,
      isPdf: false,
    },
  ];

  it('is tried again after a request that failed, while the ledger allows it', async () => {
    const state = newState();
    state.failures.set('https://kurum.example/karar/7', { failures: 1, permanent: 1, last_kind: 'not_found' });

    const result = await runAnnouncementSource(deps(state, []), spec(fetchedItem), { maxItems: 3, now: NOW });
    expect(result.leftForNextPass).toBe(1);
    expect(state.documents.has('https://kurum.example/karar/7')).toBe(false);
    expect(state.fingerprints.get(LIST_URL)?.unread).toBe(true);
  });

  it('is recorded as unreadable, and left alone, once the ledger says it will not open', async () => {
    // Three answers that say "not there": retrying for ever would cost the
    // institution a request on every pass.
    const state = newState();
    state.failures.set('https://kurum.example/karar/7', { failures: 3, permanent: 3, last_kind: 'not_found' });

    const result = await runAnnouncementSource(deps(state, []), spec(fetchedItem), { maxItems: 3, now: NOW });
    expect(result.leftForNextPass).toBe(0);
    expect(state.documents.has('https://kurum.example/karar/7')).toBe(true);
    expect(state.fingerprints.get(LIST_URL)?.unread).toBe(false);
  });
});

describe('a pass that dies half way', () => {
  it('leaves the list marked, so the next pass does not trust its fingerprint', async () => {
    const state = newState();

    // The database connection drops on the second document write - the kind of
    // failure nothing inside the pass catches.
    let inserts = 0;
    const db = fakeDb(state, (text) => {
      if (text.includes('insert into documents') && ++inserts === 2) throw new Error('connection reset');
    });

    await expect(
      runAnnouncementSource({ ...deps(state, []), db }, spec(inlineItems), { maxItems: 5, now: NOW }),
    ).rejects.toThrow('connection reset');
    expect(state.fingerprints.get(LIST_URL)?.unread).toBe(true);
  });
});

describe('a page that changes on every request', () => {
  /**
   * The Gazette's index carries an ASP.NET anti-forgery token, new on every
   * request - measured 2026-09-13, the only difference between two fetches of
   * the same day. Hashed as bytes, the page was "changed" on every poll.
   */
  it('is compared by what it lists, not by its bytes', async () => {
    let served = 0;
    const tokenServer = (async (input: string | URL | globalThis.Request) => {
      const url = String(input);
      if (url.endsWith('/robots.txt')) return new Response('', { status: 404 });
      served += 1;
      return new Response(
        `<input name="__RequestVerificationToken" type="hidden" value="token-${served}"><ul>the list</ul>`,
        { status: 200, headers: { 'content-type': 'text/html' } },
      );
    }) as unknown as typeof fetch;

    const state = newState();
    const run = () =>
      runAnnouncementSource({ ...deps(state, []), fetchImpl: tokenServer }, spec(inlineItems), {
        maxItems: 5,
        now: NOW,
      });

    const first = await run();
    expect(first.indexesUnchanged).toBe(0);

    classify.mockClear();
    const second = await run();
    expect(served).toBe(2);
    expect(second.indexesUnchanged).toBe(1);
    expect(classify).not.toHaveBeenCalled();
  });
});
