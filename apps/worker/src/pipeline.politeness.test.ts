import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@mr/db';
import { politeGapMs, runMevzuat, type PipelineDeps } from './pipeline.js';

/**
 * Not getting banned, through a real pass against a fake server.
 *
 * Three things the contract promised and the gate did not do until 2026-10-09:
 * obey a robots `Crawl-delay`, put jitter on the gap between requests, and slow
 * down when a site refuses us (403, or an index that comes back as something
 * other than the list) as it already did for a 429. Tests never reach a live
 * site (CLAUDE.md); `runMevzuat` is the smallest pass - one page, no model
 * calls - so what is measured is the gate.
 */

const SOURCE_ID = '44444444-4444-4444-8444-444444444444';

const GUNCELLENENLER = `
<div class="tab-pane" id="bugunGuncellenenMevzuat">
  <table><tbody>
    <tr><td><a href="mevzuat?MevzuatNo=1&MevzuatTur=1&MevzuatTertip=5">1</a></td>
        <td class="small">
          <a href="mevzuat?MevzuatNo=1&MevzuatTur=1&MevzuatTertip=5"><i>BİR KANUN ADI YETERİNCE UZUN</i></a>
          <i>Kanunlar </i><i>Tertip: </i> 5
        </td></tr>
  </tbody></table>
</div>`;

/** What a WAF serves instead of the page: 200, and nothing a parser can use. */
const CHALLENGE = '<html><body><p>Lütfen bekleyin, tarayıcınız doğrulanıyor…</p></body></html>';

/**
 * The text of a drizzle `sql` template with its parameters, booleans and
 * numbers included - the assertions below are about the values passed to the
 * lease, not only the words around them.
 */
function sqlText(query: unknown): string {
  const parts: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === 'string' || typeof node === 'boolean' || typeof node === 'number') {
      parts.push(String(node));
      return;
    }
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (node && typeof node === 'object') for (const value of Object.values(node)) walk(value);
  };
  walk(query);
  return parts.join(' ');
}

function fakeDb(robotsBody: string | null): { db: Database; statements: string[] } {
  const statements: string[] = [];
  const db = {
    execute: vi.fn(async (query: unknown) => {
      const text = sqlText(query);
      statements.push(text);
      if (text.includes('from sources')) return [{ id: SOURCE_ID }];
      if (text.includes('insert into crawl_runs')) return [{ id: 'run-1' }];
      if (text.includes('from robots_cache')) return [{ body: robotsBody, fetched_at: new Date() }];
      if (text.includes('acquire_domain_lease')) return [{ ok: true }];
      if (text.includes('app.raise_alert')) return [{ id: 'alert-1' }];
      return [];
    }),
  } as unknown as Database;
  return { db, statements };
}

function server(page: { status: number; body: string }): typeof fetch {
  return (async () =>
    new Response(page.body, { status: page.status, headers: { 'content-type': 'text/html; charset=utf-8' } })) as unknown as typeof fetch;
}

function deps(db: Database, fetchImpl: typeof fetch, over: Partial<PipelineDeps> = {}): PipelineDeps {
  return {
    db,
    identity: { contactEmail: 'a@b.com', infoUrl: 'https://x/crawler' },
    anthropicKey: '',
    openaiKey: '',
    summaryModel: 'm',
    classifyModel: 'm',
    minDelayMs: 5000,
    dailyBudget: 10,
    workerId: 'test',
    log: () => {},
    fetchImpl,
    ...over,
  };
}

/** The gap the pass asked the lease for, in milliseconds. */
function leaseGap(statements: string[]): number {
  const acquire = statements.find((t) => t.includes('acquire_domain_lease'));
  const match = /(\d+) milliseconds/.exec(acquire ?? '');
  if (!match) throw new Error(`no gap in: ${acquire}`);
  return Number(match[1]);
}

function released(statements: string[]): string {
  const release = statements.filter((t) => t.includes('release_domain_lease')).at(-1);
  if (!release) throw new Error('the lease was never released');
  return release;
}

afterEach(() => vi.restoreAllMocks());

describe('the gap between two requests', () => {
  it('never goes below our floor, and is not the same every time', () => {
    expect(politeGapMs(5000, null, () => 0)).toBe(5000);
    expect(politeGapMs(5000, null, () => 0.9999)).toBe(7499);
    const seen = new Set(Array.from({ length: 50 }, () => politeGapMs(5000, null)));
    expect(seen.size).toBeGreaterThan(1);
    for (const gap of seen) expect(gap).toBeGreaterThanOrEqual(5000);
  });

  it('takes the institution’s Crawl-delay when it asks for more than our floor', () => {
    expect(politeGapMs(5000, 20_000, () => 0)).toBe(20_000);
    // A Crawl-delay below our floor does not speed us up.
    expect(politeGapMs(5000, 1000, () => 0)).toBe(5000);
  });

  it('asks the lease for the robots file’s Crawl-delay in a real pass', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { db, statements } = fakeDb('User-agent: *\nCrawl-delay: 20\nAllow: /\n');

    await runMevzuat(deps(db, server({ status: 200, body: GUNCELLENENLER })), '2026-10-09');

    expect(leaseGap(statements)).toBe(20_000);
  });

  it('adds jitter on top of the floor in a real pass', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const { db, statements } = fakeDb(null);

    await runMevzuat(deps(db, server({ status: 200, body: GUNCELLENENLER })), '2026-10-09');

    expect(leaseGap(statements)).toBe(6250);
  });
});

describe('slowing down when a site refuses us', () => {
  it('does not slow down after a page that read fine', async () => {
    const { db, statements } = fakeDb(null);

    await runMevzuat(deps(db, server({ status: 200, body: GUNCELLENENLER })), '2026-10-09');

    expect(released(statements)).toMatch(/p_rate_limited\s*=>\s*false/);
  });

  it('slows the domain down after a 403, as after a 429', async () => {
    const { db, statements } = fakeDb(null);

    await runMevzuat(deps(db, server({ status: 403, body: 'Forbidden' })), '2026-10-09').catch(() => {});

    expect(released(statements)).toMatch(/p_succeeded\s*=>\s*false/);
    expect(released(statements)).toMatch(/p_rate_limited\s*=>\s*true/);
  });

  it('slows the domain down when the list comes back as a challenge page', async () => {
    const { db, statements } = fakeDb(null);

    await runMevzuat(deps(db, server({ status: 200, body: CHALLENGE })), '2026-10-09').catch(() => {});

    expect(statements.some((t) => t.includes('insert into fetch_attempts') && t.includes('empty_parse'))).toBe(true);
    expect(released(statements)).toMatch(/p_rate_limited\s*=>\s*true/);
  });

  it('does not slow down for a server that is merely unwell', async () => {
    const { db, statements } = fakeDb(null);

    await runMevzuat(deps(db, server({ status: 500, body: 'oops' })), '2026-10-09').catch(() => {});

    expect(released(statements)).toMatch(/p_rate_limited\s*=>\s*false/);
  });
});
