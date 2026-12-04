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
      if (text.includes('from sources')) return source ? [source] : [];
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

const message = (payload: Record<string, unknown>): QueueMessage => ({
  msgId: 1,
  readCount: 1,
  payload,
});

const fallback: Handler = async () => ({ ok: false, error: 'fell through' });

const emptyRun = {
  date: '2026-09-08',
  issueNumber: 33360,
  itemsInIndex: 7,
  itemsAfterStructuralFilter: 4,
  processed: [],
  totalCostUsd: 0,
};

beforeEach(() => vi.clearAllMocks());

describe('dispatching', () => {
  it('runs the adapter for a source that has one', async () => {
    const pipeline = await pipelineStub();
    pipeline.runResmiGazete.mockResolvedValue(emptyRun);
    const { db } = fakeDb({ key: 'resmi-gazete' });

    const result = await createCrawlHandler(deps(db), fallback)(
      message({ sourceId: SOURCE_ID, tier: 'in_window' }),
    );

    expect(result).toEqual({ ok: true });
    expect(pipeline.runResmiGazete).toHaveBeenCalledWith(
      expect.anything(),
      '2026-09-08',
      { maxItems: 5 },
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
    const { db } = fakeDb({ key: 'spk' });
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
