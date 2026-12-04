import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@mr/db';
import { runMevzuat, type PipelineDeps } from './pipeline.js';

/**
 * The robots gate, exercised through a real pipeline pass against a fake server.
 *
 * Tests never reach a live site (CLAUDE.md), and this is the rule that most
 * needs it: whether an exclusion is honoured cannot be asserted against a real
 * institution without asking one to forbid us. `runMevzuat` is used because it is
 * the smallest pass - one page, no model calls - so what is being measured is the
 * gate rather than everything around it.
 */

const SOURCE_ID = '44444444-4444-4444-8444-444444444444';

/** A page that parses: the gate must be passing on content, not on status. */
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

interface Recorded {
  statements: string[];
  requested: string[];
}

/**
 * A database that answers the handful of questions a pass asks, and records the
 * SQL so the assertions can look at what was written rather than only at what was
 * returned.
 */
function fakeDb(cachedRobotsBody: string | null | 'none'): { db: Database; log: Recorded } {
  const log: Recorded = { statements: [], requested: [] };

  const db = {
    execute: vi.fn(async (query: unknown) => {
      const text = sqlText(query);
      log.statements.push(text);

      if (text.includes('from sources')) return [{ id: SOURCE_ID }];
      if (text.includes('insert into crawl_runs')) return [{ id: 'run-1' }];
      if (text.includes('from robots_cache')) {
        if (cachedRobotsBody === 'none') return [];
        return [{ body: cachedRobotsBody, fetched_at: new Date() }];
      }
      if (text.includes('acquire_domain_lease')) return [{ ok: true }];
      if (text.includes('app.raise_alert')) return [{ id: 'alert-1' }];
      return [];
    }),
  } as unknown as Database;

  return { db, log };
}

/** The literal text of a drizzle `sql` template; JSON.stringify does not show it. */
function sqlText(query: unknown): string {
  const parts: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === 'string') {
      parts.push(node);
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

function deps(db: Database, fetchImpl: typeof fetch, over: Partial<PipelineDeps> = {}): PipelineDeps {
  return {
    db,
    identity: { contactEmail: 'a@b.com', infoUrl: 'https://x/crawler' },
    anthropicKey: '',
    openaiKey: '',
    summaryModel: 'm',
    classifyModel: 'm',
    minDelayMs: 0,
    dailyBudget: 10,
    workerId: 'test',
    log: () => {},
    fetchImpl,
    ...over,
  };
}

/** A server that answers /robots.txt with `robots` and everything else with the page. */
function server(
  robots: { status: number; body: string; contentType: string },
  requested: string[],
): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    requested.push(url);

    if (url.endsWith('/robots.txt')) {
      return new Response(robots.body, {
        status: robots.status,
        headers: { 'content-type': robots.contentType },
      });
    }
    return new Response(GUNCELLENENLER, {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  }) as unknown as typeof fetch;
}

const PLAIN = 'text/plain';

beforeEach(() => vi.clearAllMocks());

describe('a robots file that forbids the path', () => {
  const forbidding = {
    status: 200,
    body: 'User-agent: *\nDisallow: /\n',
    contentType: PLAIN,
  };

  it('does not make the request at all', async () => {
    const requested: string[] = [];
    const { db } = fakeDb('none');

    await expect(runMevzuat(deps(db, server(forbidding, requested)), '2026-09-09')).rejects.toThrow(
      /robots_excluded/,
    );

    // The robots file itself, and nothing else. Not a refused fetch - no fetch.
    //
    // Read from the host the request would have gone to. This used to assert
    // the www-stripped name, which is the politeness bucket and not the host:
    // RFC 9309 scopes robots.txt to scheme, host and port, and on BDDK the
    // stripped name does not even resolve.
    expect(requested).toEqual(['https://www.mevzuat.gov.tr/robots.txt']);
  });

  /**
   * Before the lease, deliberately. A request the institution forbids must not
   * spend a slot in the day's budget, and must not be delayed by the politeness
   * gap before being refused: it should simply not happen.
   */
  it('refuses before taking the politeness lease', async () => {
    const { db, log } = fakeDb('none');

    await runMevzuat(deps(db, server(forbidding, log.requested)), '2026-09-09').catch(() => {});

    expect(log.statements.some((t) => t.includes('acquire_domain_lease'))).toBe(false);
  });

  /**
   * The answer to "what did you do on our site" has to include the things we
   * decided not to do.
   */
  it('records the refusal as an attempt', async () => {
    const { db, log } = fakeDb('none');

    await runMevzuat(deps(db, server(forbidding, log.requested)), '2026-09-09').catch(() => {});

    const attempts = log.statements.filter((t) => t.includes('insert into fetch_attempts'));
    expect(attempts.some((t) => t.includes('robots_excluded'))).toBe(true);
  });

  /**
   * An exclusion is the one refusal that never heals on its own: from here the
   * source goes quiet with no error and no empty inbox anybody notices. A person
   * has to read the new file and decide.
   */
  it('raises an alert, because nothing else will notice', async () => {
    const { db, log } = fakeDb('none');

    await runMevzuat(deps(db, server(forbidding, log.requested)), '2026-09-09').catch(() => {});

    const alert = log.statements.find((t) => t.includes('raise_alert'));
    expect(alert).toBeDefined();
    // p1 to p3 are the only values alert_severity has. The call this replaced
    // cast 'warning', which the database refuses - so it threw, and the one
    // refusal that never heals by itself raised nothing.
    expect(alert).toMatch(/\bp2\b/);
    expect(alert).not.toContain('warning');
  });
});

describe('a robots file that allows the path', () => {
  it('goes on to fetch the page', async () => {
    const requested: string[] = [];
    const { db } = fakeDb('none');

    const result = await runMevzuat(
      deps(db, server({ status: 200, body: 'User-agent: *\nAllow: /\n', contentType: PLAIN }, requested)),
      '2026-09-09',
    );

    expect(result.listed).toBe(1);
    expect(requested).toEqual(['https://www.mevzuat.gov.tr/robots.txt', 'https://www.mevzuat.gov.tr/']);
  });

  /**
   * The real file, as measured on 2026-09-09: 64 `Noindex:` lines addressed to
   * Googlebot and no rule about fetching. Reading Noindex as a Disallow would
   * have stopped both working sources dead - and the Gazette's file is the same
   * shape, which is how close this came to switching the product off.
   */
  it('does not treat Noindex lines as a prohibition on fetching', async () => {
    const { db } = fakeDb(
      ['User-agent: Googlebot', 'Noindex:/MevzuatMetin/3.5.20059986.pdf', 'Noindex:/x.pdf'].join('\n'),
    );

    const result = await runMevzuat(
      deps(db, server({ status: 200, body: '', contentType: PLAIN }, [])),
      '2026-09-09',
    );

    expect(result.listed).toBe(1);
  });
});

describe('a site that serves something other than a robots file', () => {
  /**
   * Measured on 2026-09-09: kvkk.gov.tr answers /robots.txt with 200 and its own
   * home page. Parsed as robots that yields no rules - indistinguishable from a
   * file permitting everything - so it must be stored as absence, not as a
   * permission nobody granted.
   */
  it('stores an HTML page served at /robots.txt as absence, not as permission', async () => {
    const { db, log } = fakeDb('none');
    const events: Record<string, unknown>[] = [];

    await runMevzuat(
      deps(
        db,
        server(
          { status: 200, body: '<!doctype html><html><title>KVKK</title></html>', contentType: 'text/html' },
          log.requested,
        ),
        { log: (e) => events.push(e) },
      ),
      '2026-09-09',
    );

    expect(events.find((e) => e.event === 'robots_fetched')).toMatchObject({ result: 'absent' });
  });

  /**
   * Absence is not permission, but it is not prohibition either: what fills the
   * silence is our own contract - one request at a time, five seconds apart,
   * inside a learned window, under a daily ceiling. Refusing to crawl a site with
   * no robots file would switch off most of the catalogue.
   */
  it('still crawls, under our own rules', async () => {
    const { db, log } = fakeDb('none');

    const result = await runMevzuat(
      deps(db, server({ status: 404, body: 'Not Found', contentType: 'text/html' }, log.requested)),
      '2026-09-09',
    );

    expect(result.listed).toBe(1);
    expect(log.statements.some((t) => t.includes('acquire_domain_lease'))).toBe(true);
  });

  /**
   * Every request to an institution is logged, including this one. It is exempt
   * from the lease and the budget - a domain must not be able to spend its
   * allowance asking permission - but not from the record.
   */
  it('records the robots request itself as an attempt', async () => {
    const { db, log } = fakeDb('none');

    await runMevzuat(
      deps(db, server({ status: 404, body: 'Not Found', contentType: 'text/html' }, log.requested)),
      '2026-09-09',
    );

    const attempts = log.statements.filter((t) => t.includes('insert into fetch_attempts'));
    expect(attempts.length).toBeGreaterThanOrEqual(2);
  });
});

describe('the cache', () => {
  /**
   * A cached answer means no second request. Asking every institution for its
   * robots file before every request would itself be impolite, and the file
   * changes on the order of years.
   */
  it('does not re-fetch robots.txt when a cached copy is still good', async () => {
    const requested: string[] = [];
    const { db } = fakeDb('User-agent: *\nAllow: /\n');

    await runMevzuat(
      deps(db, server({ status: 200, body: 'User-agent: *\nDisallow: /\n', contentType: PLAIN }, requested)),
      '2026-09-09',
    );

    expect(requested).toEqual(['https://www.mevzuat.gov.tr/']);
  });

  /** A cached absence is an answer too, and must not be re-asked either. */
  it('honours a cached absence without asking again', async () => {
    const requested: string[] = [];
    const { db } = fakeDb(null);

    const result = await runMevzuat(
      deps(db, server({ status: 200, body: 'User-agent: *\nDisallow: /\n', contentType: PLAIN }, requested)),
      '2026-09-09',
    );

    expect(result.listed).toBe(1);
    expect(requested).toEqual(['https://www.mevzuat.gov.tr/']);
  });
});
