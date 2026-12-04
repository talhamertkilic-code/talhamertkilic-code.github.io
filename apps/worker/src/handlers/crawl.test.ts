import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { Database } from '@mr/db';
import { createCrawlHandler, type CrawlDeps } from './crawl.js';
import type { Handler, QueueMessage } from '../consumer.js';

vi.mock('../pipeline.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, runResmiGazete: vi.fn() };
});

async function pipelineStub() {
  return (await import('../pipeline.js')) as unknown as { runResmiGazete: ReturnType<typeof vi.fn> };
}

/**
 * A well-formed v4 UUID, version and variant nibbles included. An all-threes
 * string looks like a uuid and is not one - the variant nibble must be 8, 9, a
 * or b - and zod is right to reject it, which is how this constant was caught.
 */
const SOURCE_ID = '33333333-3333-4333-8333-333333333333';

/**
 * The literal text of a drizzle `sql` template.
 *
 * JSON.stringify does not show it: the chunks are class instances holding string
 * arrays, so a naive stringify yields a shape with none of the SQL in it - and a
 * fake that matches on that silently answers every query the same way.
 */
function sqlText(query: unknown): string {
  const parts: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === 'string') { parts.push(node); return; }
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node && typeof node === 'object') {
      for (const value of Object.values(node)) walk(value);
    }
  };
  walk(query);
  return parts.join(' ');
}

/** Records the SQL the handler issues, and answers the source lookup. */
function fakeDb(source: { key: string } | null) {
  const statements: string[] = [];
  const db = {
    execute: vi.fn(async (query: unknown) => {
      const text = sqlText(query);
      statements.push(text);
      if (text.includes('from sources')) {
        return source
          ? [{ poll_interval_in_window_s: 900, poll_interval_off_window_s: 14400, ...source }]
          : [];
      }
      return [];
    }),
  } as unknown as Database;
  return { db, statements };
}

function deps(db: Database, over: Partial<CrawlDeps> = {}): CrawlDeps {
  return {
    pipeline: {
      db,
      identity: { contactEmail: 'a@b.com', infoUrl: 'https://x/bot' },
      anthropicKey: 'k',
      openaiKey: 'k',
      summaryModel: 'm',
      classifyModel: 'm',
      minDelayMs: 5000,
      dailyBudget: 10,
      workerId: 'w',
      log: () => {},
    },
    log: () => {},
    today: () => '2026-09-08',
    ...over,
  };
}

/** Fresh by default: the staleness guard is exercised by its own tests. */
const message = (payload: Record<string, unknown>, enqueuedAt = new Date()): QueueMessage => ({
  msgId: 1,
  readCount: 1,
  enqueuedAt,
  payload,
});

const fallback: Handler = async () => ({ ok: false, error: 'fell through' });

const emptyRun = {
  date: '2026-09-08',
  issueNumber: 33360,
  itemsInIndex: 7,
  itemsAfterStructuralFilter: 4,
  processed: [],
  documentsStored: 0,
  documentsAlreadyKnown: 0,
  totalCostUsd: 0,
  miscNoticesUrl: null,
  indexesRead: ['https://www.resmigazete.gov.tr/fihrist?tarih=2026-09-08'],
  itemsAlreadyRead: 0,
  leftForNextPass: 0,
};

beforeEach(() => vi.clearAllMocks());

/**
 * Spending, switched off.
 *
 * Every lira this system spends before it has a customer goes on the two model
 * calls a pass makes. The pause has to stop the pass *before* it fetches - not
 * fail somewhere inside it - or the run leaves half-read indexes and spent
 * retry budget behind, and turning it off again would not give back what was
 * skipped.
 */
describe('while paid work is paused', () => {
  it('runs no pass, asks the database nothing, and does not fail the message', async () => {
    const pipeline = await pipelineStub();
    const { db, statements } = fakeDb({ key: 'resmi-gazete' });
    const lines: Record<string, unknown>[] = [];

    const handler = createCrawlHandler(
      deps(db, { paidWorkPaused: true, log: (event) => lines.push(event) }),
      fallback,
    );
    const result = await handler(message({ sourceId: SOURCE_ID, tier: 'in_window' }));

    // Success, so the tick is archived rather than retried: the next tick asks
    // again, and nothing piles up while we are paused.
    expect(result.ok).toBe(true);
    expect(pipeline.runResmiGazete).not.toHaveBeenCalled();
    // Not even the source lookup: a paused worker touches nothing.
    expect(statements).toHaveLength(0);
    expect(lines[0]).toMatchObject({ event: 'crawl_skipped', reason: 'paid work is paused' });
  });

  it('crawls again the moment it is unset', async () => {
    const pipeline = await pipelineStub();
    pipeline.runResmiGazete.mockResolvedValue(emptyRun);
    const { db } = fakeDb({ key: 'resmi-gazete' });

    const handler = createCrawlHandler(deps(db, { paidWorkPaused: false }), fallback);
    const result = await handler(message({ sourceId: SOURCE_ID, tier: 'in_window' }));

    expect(result.ok).toBe(true);
    expect(pipeline.runResmiGazete).toHaveBeenCalledTimes(1);
  });
});

/**
 * A queued crawl carries a decision, not just an instruction.
 *
 * app.due_sources evaluates the whole politeness contract at the moment it
 * writes the message - are we inside the publication window, have four hours
 * passed since the last probe, is any of the probe's budget share left. None of
 * that is re-checked when the message is read, so a message that waited must not
 * be acted on.
 */
describe('a message that outlived the decision behind it', () => {
  const at = (iso: string) => () => new Date(iso);

  it('refuses an in-window pass older than the polling interval', async () => {
    const pipeline = await pipelineStub();
    const { db } = fakeDb({ key: 'resmi-gazete' });
    const logged: Record<string, unknown>[] = [];

    const result = await createCrawlHandler(
      deps(db, { log: (e) => logged.push(e), now: at('2026-09-08T09:00:00Z') }),
      fallback,
    )(message({ sourceId: SOURCE_ID, tier: 'in_window' }, new Date('2026-09-08T08:30:00Z')));

    expect(result).toEqual({ ok: true });
    expect(pipeline.runResmiGazete).not.toHaveBeenCalled();
    expect(logged.at(-1)).toMatchObject({ event: 'crawl_skipped', reason: 'stale' });
  });

  /**
   * The case that matters most. Measured on this database: 52 off-window probes
   * for one source, written five minutes apart while nothing consumed them. Run
   * on recovery they would have gone out back to back, when the rule that allows
   * them at all is that they are at least four hours apart.
   */
  it('refuses an off-window probe that has waited past its four-hour spacing', async () => {
    const pipeline = await pipelineStub();
    const { db } = fakeDb({ key: 'resmi-gazete' });

    const result = await createCrawlHandler(
      deps(db, { now: at('2026-09-08T18:00:00Z') }),
      fallback,
    )(message({ sourceId: SOURCE_ID, tier: 'off_window' }, new Date('2026-09-08T09:00:00Z')));

    expect(result).toEqual({ ok: true });
    expect(pipeline.runResmiGazete).not.toHaveBeenCalled();
  });

  /**
   * The off-window allowance is four hours, not fifteen minutes. Judging a probe
   * by the in-window interval would discard every probe the scheduler ever wrote,
   * and the publication window would stop being corrected - silently, because a
   * probe that never runs produces no error.
   */
  it('allows an off-window probe that would be stale as an in-window pass', async () => {
    const pipeline = await pipelineStub();
    pipeline.runResmiGazete.mockResolvedValue(emptyRun);
    const { db } = fakeDb({ key: 'resmi-gazete' });

    const result = await createCrawlHandler(
      deps(db, { now: at('2026-09-08T10:00:00Z') }),
      fallback,
    )(message({ sourceId: SOURCE_ID, tier: 'off_window' }, new Date('2026-09-08T09:00:00Z')));

    expect(result).toEqual({ ok: true });
    expect(pipeline.runResmiGazete).toHaveBeenCalled();
  });

  it('runs a message read promptly, which is the normal case', async () => {
    const pipeline = await pipelineStub();
    pipeline.runResmiGazete.mockResolvedValue(emptyRun);
    const { db } = fakeDb({ key: 'resmi-gazete' });

    const result = await createCrawlHandler(
      deps(db, { now: at('2026-09-08T09:00:10Z') }),
      fallback,
    )(message({ sourceId: SOURCE_ID, tier: 'in_window' }, new Date('2026-09-08T09:00:00Z')));

    expect(result).toEqual({ ok: true });
    expect(pipeline.runResmiGazete).toHaveBeenCalled();
  });

  /**
   * The skip must come before the poll is recorded. Marking a source polled for
   * work we declined would push the next real pass a full interval into the
   * future, and the source would be crawled at half the intended rate.
   */
  it('does not record a poll for a pass it skipped', async () => {
    const { db, statements } = fakeDb({ key: 'resmi-gazete' });

    await createCrawlHandler(deps(db, { now: at('2026-09-08T09:00:00Z') }), fallback)(
      message({ sourceId: SOURCE_ID, tier: 'in_window' }, new Date('2026-09-08T08:00:00Z')),
    );

    expect(statements.some((t) => t.includes('mark_source_polled'))).toBe(false);
  });
});

describe('dispatching', () => {
  it('runs the adapter for a source that has one', async () => {
    const pipeline = await pipelineStub();
    pipeline.runResmiGazete.mockResolvedValue(emptyRun);
    const { db } = fakeDb({ key: 'resmi-gazete' });

    const result = await createCrawlHandler(deps(db), fallback)(
      message({ sourceId: SOURCE_ID, tier: 'in_window' }),
    );

    expect(result).toEqual({ ok: true });
    // Eight inside the window: a supplementary issue can bring thirty items,
    // and what a pass does not reach it leaves marked for the next one.
    expect(pipeline.runResmiGazete).toHaveBeenCalledWith(
      expect.anything(),
      '2026-09-08',
      { maxItems: 8 },
    );
  });

  /**
   * The probe is a question, not a crawl: it asks whether anything appeared
   * outside the window we believe in. One item answers that, and taking more
   * would turn the mechanism that keeps the window honest into the
   * round-the-clock crawling the politeness contract forbids.
   */
  it('takes only one item on an off-window probe', async () => {
    const pipeline = await pipelineStub();
    pipeline.runResmiGazete.mockResolvedValue(emptyRun);
    const { db } = fakeDb({ key: 'resmi-gazete' });

    await createCrawlHandler(deps(db), fallback)(
      message({ sourceId: SOURCE_ID, tier: 'off_window' }),
    );

    expect(pipeline.runResmiGazete.mock.calls[0]?.[2]).toEqual({ maxItems: 1 });
  });

  it('hands a payload it does not recognise to the fallback', async () => {
    const { db } = fakeDb({ key: 'resmi-gazete' });
    const result = await createCrawlHandler(deps(db), fallback)(
      message({ job: 'learn-windows' }),
    );
    expect(result).toEqual({ ok: false, error: 'fell through' });
  });
});

describe('the kill switch wins races', () => {
  /**
   * `suspended` is what we promise an institution that asks us to stop, so it
   * has to beat a job already sitting on the queue. Not fetching is the job
   * being done, not the job failing - a retry here would be the system arguing
   * with its own kill switch.
   */
  it('treats a source suspended after enqueueing as a success', async () => {
    const pipeline = await pipelineStub();
    const { db } = fakeDb(null);

    const result = await createCrawlHandler(deps(db), fallback)(
      message({ sourceId: SOURCE_ID, tier: 'in_window' }),
    );

    expect(result).toEqual({ ok: true });
    expect(pipeline.runResmiGazete).not.toHaveBeenCalled();
  });

  it('does not retry a source with no adapter', async () => {
    // A key no adapter will ever have. This test named real sources twice - `spk`,
    // then `masak` - and broke both times on the day that source got an adapter,
    // timing out against a real pass instead of asserting anything. What it
    // tests is catalogue drift, and drift does not need a real institution to
    // happen to.
    const { db } = fakeDb({ key: 'katalogda-var-adaptoru-yok' });
    const result = await createCrawlHandler(deps(db), fallback)(
      message({ sourceId: SOURCE_ID, tier: 'in_window' }),
    );
    // The catalogue pauses sources without adapters, so this is drift rather
    // than a transient failure, and no amount of retrying fixes drift.
    expect(result).toMatchObject({ ok: false, permanent: true });
  });
});

describe('failures', () => {
  /**
   * The politeness layer refusing is the system working: the daily budget is
   * spent, or the circuit is open. Retrying would be an attempt to get around
   * our own rate limit, which is precisely the behaviour that earns a ban.
   */
  it('accepts a politeness refusal instead of retrying it', async () => {
    const pipeline = await pipelineStub();
    pipeline.runResmiGazete.mockRejectedValue(
      new Error('fihrist could not be fetched: politeness'),
    );
    const { db } = fakeDb({ key: 'resmi-gazete' });

    expect(
      await createCrawlHandler(deps(db), fallback)(message({ sourceId: SOURCE_ID, tier: 'in_window' })),
    ).toEqual({ ok: true });
  });

  it('retries a genuine fetch failure', async () => {
    const pipeline = await pipelineStub();
    pipeline.runResmiGazete.mockRejectedValue(new Error('fihrist could not be fetched: empty_parse'));
    const { db } = fakeDb({ key: 'resmi-gazete' });

    const result = await createCrawlHandler(deps(db), fallback)(
      message({ sourceId: SOURCE_ID, tier: 'in_window' }),
    );
    expect(result.ok).toBe(false);
    expect(result.permanent).toBeUndefined();
  });

  /**
   * The cadence counts attempts, not successes. Marking after the work would let
   * a failing source be retried on every scheduler tick - hammering an
   * institution that has just refused us, which is the opposite of the intent.
   */
  it('records the poll before doing the work, so a failure still waits its turn', async () => {
    const pipeline = await pipelineStub();
    pipeline.runResmiGazete.mockRejectedValue(new Error('anything'));
    const { db, statements } = fakeDb({ key: 'resmi-gazete' });

    await createCrawlHandler(deps(db), fallback)(message({ sourceId: SOURCE_ID, tier: 'in_window' }));

    expect(statements.some((s) => s.includes('mark_source_polled'))).toBe(true);
  });
});

/**
 * What the log line claims the pass achieved.
 *
 * Found on the live database: crawl_runs said three new documents on a day the
 * documents table gained none, because the count was `processed.length` - every
 * item the pass touched, including the ones it could not fetch, the scanned PDFs
 * with no readable text, and the ones the classifier dropped as irrelevant.
 * Effort reported as output, which is the shape of failure this project spends
 * most of its effort refusing.
 */
describe('what the pass reports it produced', () => {
  const busyRun = {
    ...emptyRun,
    // Five items attempted: two stored, one recognised from a previous pass,
    // two that produced nothing at all.
    processed: [{}, {}, {}, {}, {}],
    documentsStored: 2,
    documentsAlreadyKnown: 1,
  };

  it('separates what it attempted from what it stored', async () => {
    const pipeline = await pipelineStub();
    pipeline.runResmiGazete.mockResolvedValue(busyRun);
    const { db } = fakeDb({ key: 'resmi-gazete' });
    const logged: Record<string, unknown>[] = [];

    await createCrawlHandler(deps(db, { log: (e) => logged.push(e) }), fallback)(
      message({ sourceId: SOURCE_ID, tier: 'in_window' }),
    );

    const done = logged.find((l) => l['attempted'] !== undefined);
    expect(done).toMatchObject({ attempted: 5, stored: 2, alreadyKnown: 1 });
  });

  /** A pass that produced nothing has to say nothing, not five. */
  it('reports nothing stored when nothing was stored', async () => {
    const pipeline = await pipelineStub();
    pipeline.runResmiGazete.mockResolvedValue({
      ...emptyRun,
      processed: [{}, {}, {}],
      documentsStored: 0,
    });
    const { db } = fakeDb({ key: 'resmi-gazete' });
    const logged: Record<string, unknown>[] = [];

    await createCrawlHandler(deps(db, { log: (e) => logged.push(e) }), fallback)(
      message({ sourceId: SOURCE_ID, tier: 'in_window' }),
    );

    const done = logged.find((l) => l['attempted'] !== undefined);
    expect(done).toMatchObject({ attempted: 3, stored: 0 });
  });
});
