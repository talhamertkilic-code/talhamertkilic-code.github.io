import { describe, expect, it, vi } from 'vitest';
import type { Database } from '@mr/db';
import { createExtractDeadlinesHandler, createLearnWindowsHandler, createSilenceCheckHandler } from './maintenance.js';
import type { QueueMessage } from '../consumer.js';

/**
 * These exercise the handlers against a stubbed data layer. The SQL itself is
 * covered by the guard suite in @mr/db and, once migrations are applied, by
 * behaviour tests against a real Postgres; what is worth pinning here is the
 * decision each handler makes with the rows it is given.
 */

const message: QueueMessage = { msgId: 1, readCount: 1, enqueuedAt: new Date(), payload: {} };

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    listActiveSources: vi.fn(),
    publicationObservations: vi.fn(),
    saveLearnedWindow: vi.fn(),
    silentSources: vi.fn(),
    raiseAlert: vi.fn(),
    resolveAlert: vi.fn(),
    documentsToScan: vi.fn(),
    storeDeadlines: vi.fn(),
    keptDeadlinesToReread: vi.fn(async () => []),
    settleKeptDeadlines: vi.fn(),
  };
});

const db = {} as Database;
const log = () => {};

async function mocked() {
  return (await import('@mr/db')) as unknown as {
    listActiveSources: ReturnType<typeof vi.fn>;
    publicationObservations: ReturnType<typeof vi.fn>;
    saveLearnedWindow: ReturnType<typeof vi.fn>;
    silentSources: ReturnType<typeof vi.fn>;
    raiseAlert: ReturnType<typeof vi.fn>;
    resolveAlert: ReturnType<typeof vi.fn>;
  };
}

const seed = [{ daysOfWeek: [], startHour: 6, endHour: 11 }];

function evenings(count: number): Date[] {
  return Array.from({ length: count }, (_, i) => {
    const day = new Date('2026-06-01T00:00:00Z');
    day.setUTCDate(day.getUTCDate() + i);
    return new Date(`${day.toISOString().slice(0, 10)}T20:30:00+03:00`);
  });
}

describe('learn-windows', () => {
  it('widens a window to cover an hour the source reliably publishes at', async () => {
    const db_ = await mocked();
    db_.listActiveSources.mockResolvedValue([
      { id: 's1', key: 'resmi-gazete', nameTr: 'Resmî Gazete', scheduleSeed: seed, learnedWindow: null },
    ]);
    db_.publicationObservations.mockResolvedValue(evenings(40));
    db_.saveLearnedWindow.mockResolvedValue(undefined);

    expect(await createLearnWindowsHandler({ db, log })(message)).toEqual({ ok: true });

    const written = db_.saveLearnedWindow.mock.calls[0]?.[2] as { startHour: number; endHour: number }[];
    expect(written.some((w) => w.startHour <= 20 && w.endHour >= 20)).toBe(true);
    // The seed is never given up: a human established the morning window, and
    // ninety quiet mornings are not evidence the institution stopped.
    expect(written.some((w) => w.startHour <= 6 && w.endHour >= 6)).toBe(true);
  });

  /**
   * Writing an unchanged window would churn updated_at and make the audit trail
   * claim something changed on a night when nothing did.
   */
  it('writes nothing when there is not enough evidence to learn from', async () => {
    const db_ = await mocked();
    db_.listActiveSources.mockResolvedValue([
      { id: 's1', key: 'spk', nameTr: 'SPK', scheduleSeed: seed, learnedWindow: null },
    ]);
    db_.publicationObservations.mockResolvedValue(evenings(3));
    db_.saveLearnedWindow.mockClear();

    await createLearnWindowsHandler({ db, log })(message);

    expect(db_.saveLearnedWindow).not.toHaveBeenCalled();
  });

  it('writes nothing when the learned window matches what is already stored', async () => {
    const db_ = await mocked();
    db_.listActiveSources.mockResolvedValue([
      { id: 's1', key: 'spk', nameTr: 'SPK', scheduleSeed: seed, learnedWindow: seed },
    ]);
    db_.publicationObservations.mockResolvedValue([]);
    db_.saveLearnedWindow.mockClear();

    await createLearnWindowsHandler({ db, log })(message);

    expect(db_.saveLearnedWindow).not.toHaveBeenCalled();
  });

  it('keeps going when one source has no history at all', async () => {
    const db_ = await mocked();
    db_.listActiveSources.mockResolvedValue([
      { id: 'a', key: 'yeni', nameTr: 'Yeni', scheduleSeed: seed, learnedWindow: null },
      { id: 'b', key: 'eski', nameTr: 'Eski', scheduleSeed: seed, learnedWindow: null },
    ]);
    db_.publicationObservations.mockImplementation(async (_db: unknown, id: string) =>
      id === 'b' ? evenings(40) : [],
    );
    db_.saveLearnedWindow.mockClear();

    expect(await createLearnWindowsHandler({ db, log })(message)).toEqual({ ok: true });
    expect(db_.saveLearnedWindow).toHaveBeenCalledTimes(1);
  });
});

describe('silence-check', () => {
  const quiet = {
    source_id: 's1',
    source_key: 'spk',
    name_tr: 'Sermaye Piyasası Kurulu',
    quiet_days: 12,
    typical_gap_days: '3.0',
    last_document_at: '2026-08-27T09:00:00Z',
  };

  it('raises one deduplicated alert per silent source', async () => {
    const db_ = await mocked();
    db_.silentSources.mockResolvedValue([quiet]);
    db_.listActiveSources.mockResolvedValue([]);
    db_.raiseAlert.mockClear();

    await createSilenceCheckHandler({ db, log })(message);

    const raised = db_.raiseAlert.mock.calls[0]?.[1] as { dedupeKey: string; messageTr: string };
    // Stable across repeats: one problem is one alert however often the hourly
    // check sees it, which is what keeps the channel worth reading.
    expect(raised.dedupeKey).toBe('spk:silence');
    expect(raised.messageTr).toContain('12 gündür');
  });

  /**
   * Four times the normal gap may be a slow fortnight; six times is broken. The
   * ratio is against the source's own rhythm, so a weekly bulletin and a daily
   * gazette are judged on the same terms without sharing a threshold.
   */
  it('escalates only when a source is far past its own rhythm', async () => {
    const db_ = await mocked();
    db_.listActiveSources.mockResolvedValue([]);

    db_.silentSources.mockResolvedValue([{ ...quiet, quiet_days: 12, typical_gap_days: '3.0' }]);
    db_.raiseAlert.mockClear();
    await createSilenceCheckHandler({ db, log })(message);
    expect((db_.raiseAlert.mock.calls[0]?.[1] as { severity: string }).severity).toBe('p2');

    db_.silentSources.mockResolvedValue([{ ...quiet, quiet_days: 21, typical_gap_days: '3.0' }]);
    db_.raiseAlert.mockClear();
    await createSilenceCheckHandler({ db, log })(message);
    expect((db_.raiseAlert.mock.calls[0]?.[1] as { severity: string }).severity).toBe('p1');
  });

  /**
   * An operator who arrives to a board of stale alerts stops reading the board,
   * and then the real one is missed too.
   */
  it('closes the alert for a source that has started publishing again', async () => {
    const db_ = await mocked();
    db_.silentSources.mockResolvedValue([]);
    db_.listActiveSources.mockResolvedValue([
      { id: 's1', key: 'spk', nameTr: 'SPK', scheduleSeed: seed, learnedWindow: null },
    ]);
    db_.resolveAlert.mockClear();

    await createSilenceCheckHandler({ db, log })(message);

    expect(db_.resolveAlert).toHaveBeenCalledWith(db, 'spk:silence', expect.any(String));
  });

  it('does not close an alert for a source that is still silent', async () => {
    const db_ = await mocked();
    db_.silentSources.mockResolvedValue([quiet]);
    db_.listActiveSources.mockResolvedValue([
      { id: 's1', key: 'spk', nameTr: 'SPK', scheduleSeed: seed, learnedWindow: null },
    ]);
    db_.resolveAlert.mockClear();

    await createSilenceCheckHandler({ db, log })(message);

    expect(db_.resolveAlert).not.toHaveBeenCalled();
  });

  it('reports success even when nothing is wrong', async () => {
    const db_ = await mocked();
    db_.silentSources.mockResolvedValue([]);
    db_.listActiveSources.mockResolvedValue([]);
    expect(await createSilenceCheckHandler({ db, log })(message)).toEqual({ ok: true });
  });
});

describe('extract-deadlines', () => {
  async function stubs() {
    return (await import('@mr/db')) as unknown as {
      documentsToScan: ReturnType<typeof vi.fn>;
      storeDeadlines: ReturnType<typeof vi.fn>;
      keptDeadlinesToReread: ReturnType<typeof vi.fn>;
      settleKeptDeadlines: ReturnType<typeof vi.fn>;
    };
  }

  it('stores what the reader finds, and marks a document with no date as read too', async () => {
    const s = await stubs();
    s.documentsToScan.mockReset();
    s.storeDeadlines.mockReset();
    s.documentsToScan
      .mockResolvedValueOnce([
        { id: 'with-date', bodyText: 'MADDE 3 – (1) Bu Yönetmelik 1/1/2027 tarihinde yürürlüğe girer.', publishedOn: '2026-09-04' },
        { id: 'without', bodyText: 'MADDE 2 – Kira bedelinin belirlenmesinde esas alınacak oran açıklanır.', publishedOn: '2026-09-02' },
      ])
      .mockResolvedValueOnce([]);

    const result = await createExtractDeadlinesHandler({ db, log })(message);

    expect(result).toEqual({ ok: true });
    const calls = s.storeDeadlines.mock.calls.map((c) => [c[1], (c[3] as { dueOn: string }[]).map((i) => i.dueOn)]);
    expect(calls).toEqual([
      ['with-date', ['2027-01-01']],
      ['without', []],
    ]);
  });

  it('stops at its per-run bound, leaving the rest for the next hour', async () => {
    const s = await stubs();
    s.documentsToScan.mockReset();
    s.storeDeadlines.mockReset();
    const doc = (i: number) => ({ id: `d-${i}`, bodyText: 'Metin.', publishedOn: null });
    s.documentsToScan.mockImplementation(async (_db: unknown, _v: string, limit: number) =>
      Array.from({ length: limit }, (_, i) => doc(i)),
    );

    await createExtractDeadlinesHandler({ db, log }, 5)(message);

    expect(s.storeDeadlines).toHaveBeenCalledTimes(5);
  });

  /**
   * The retention sweep empties an archived document's text and keeps its
   * entries' sentences. A corrected reader has only those to go on, and an entry
   * it no longer finds there leaves the calendar.
   */
  it('re-reads an archived document from the sentences it kept', async () => {
    const s = await stubs();
    s.documentsToScan.mockReset();
    s.documentsToScan.mockResolvedValue([]);
    s.settleKeptDeadlines.mockReset();
    const court =
      'Anılan madde hükmü, 18.06.2026 tarihinde yapılan ilk oylamada nisap sağlanamaması üzerine 01.07.2026 ' +
      'tarihinde yapılan ikinci görüşme öncesi 20.06.2026 tarihinde yürürlüğe girmiştir.';
    s.keptDeadlinesToReread
      .mockResolvedValueOnce([
        {
          documentId: 'ruling',
          publishedOn: '2026-07-01',
          rows: [
            { id: 'r1', kind: 'effective', dueOn: '2026-06-18', quote: court },
            { id: 'r2', kind: 'effective', dueOn: '2026-06-20', quote: court },
          ],
        },
        {
          documentId: 'decision',
          publishedOn: '2026-09-18',
          rows: [{ id: 'k1', kind: 'effective', dueOn: '2026-09-18', quote: 'Bu Karar yayımı tarihinde yürürlüğe girer.' }],
        },
      ])
      .mockResolvedValueOnce([]);

    await createExtractDeadlinesHandler({ db, log })(message);

    expect(s.settleKeptDeadlines.mock.calls.map((c) => [c[1], c[3]])).toEqual([
      ['ruling', { keep: [], drop: ['r1', 'r2'] }],
      ['decision', { keep: ['k1'], drop: [] }],
    ]);
  });
});
