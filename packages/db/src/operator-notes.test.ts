import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import type { Database } from './client.js';
import { deliverOperatorNotes, fitForTelegram } from './operator-notes.js';

/**
 * The courier, without a database or a network.
 *
 * What matters here is what happens when a send fails, because that is the path
 * nobody exercises by hand: the watchman's whole value is an alarm that arrives
 * during an outage, and an outage is exactly when Telegram is the next thing to
 * be unreachable. A note that is lost on a failed send is a watchman that only
 * works when nothing is wrong.
 */

interface Call {
  text: string;
  settled?: { id: string; ok: boolean; detail: string | null };
}

/**
 * A database that answers the two calls this module makes.
 *
 * Deliberately a stub rather than a mock of drizzle: the SQL is proven against a
 * real Postgres in the live suite, and what is under test here is the loop.
 */
function stubDb(notes: { id: string; body_tr: string }[], log: Call[]): Database {
  const dialect = new PgDialect();
  let handed = false;

  return {
    execute: vi.fn(async (query: SQL) => {
      // The same rendering drizzle would hand to postgres-js, so the assertions
      // below are about the statement that would actually run.
      const { sql: text, params } = dialect.sqlToQuery(query);

      if (text.includes('claim_operator_notes')) {
        if (handed) return [];
        handed = true;
        return notes;
      }

      if (text.includes('settle_operator_note')) {
        log.push({
          text,
          settled: {
            id: String(params[0]),
            ok: params[1] === true,
            detail: (params[2] as string | null) ?? null,
          },
        });
        return [];
      }

      return [];
    }),
  } as unknown as Database;
}

describe('the operator note courier', () => {
  it('marks a delivered note delivered', async () => {
    const log: Call[] = [];
    const db = stubDb([{ id: '7', body_tr: 'sistem çalışmıyor' }], log);

    const sent: string[] = [];
    const result = await deliverOperatorNotes(db, async (text) => {
      sent.push(text);
      return { ok: true };
    });

    expect(sent).toEqual(['sistem çalışmıyor']);
    expect(result).toEqual({ claimed: 1, delivered: 1, failed: 0 });
    expect(log.at(-1)?.settled).toEqual({ id: '7', ok: true, detail: null });
  });

  it('leaves a failed note for the next round, with the reason', async () => {
    const log: Call[] = [];
    const db = stubDb([{ id: '9', body_tr: 'bir şey bozuk' }], log);

    const result = await deliverOperatorNotes(db, async () => ({
      ok: false,
      detail: 'http 502',
    }));

    expect(result).toEqual({ claimed: 1, delivered: 0, failed: 1 });
    // Not delivered, so `app.settle_operator_note` releases the claim and the
    // next pass - in this process or the other one - picks it up again.
    expect(log.at(-1)?.settled).toEqual({ id: '9', ok: false, detail: 'http 502' });
  });

  it('treats a thrown send as a failure rather than letting it escape', async () => {
    const log: Call[] = [];
    const db = stubDb([{ id: '11', body_tr: 'kritik' }], log);

    // fetch rejects on DNS failure, which is a plausible shape of the outage
    // this note is about. An unhandled rejection inside a timer would take the
    // API down with it.
    const result = await deliverOperatorNotes(db, async () => {
      throw new Error('getaddrinfo ENOTFOUND api.telegram.org');
    });

    expect(result).toEqual({ claimed: 1, delivered: 0, failed: 1 });
    expect(log.at(-1)?.settled?.ok).toBe(false);
    expect(log.at(-1)?.settled?.detail).toContain('ENOTFOUND');
  });

  it('carries every claimed note even when one of them fails', async () => {
    const log: Call[] = [];
    const db = stubDb(
      [
        { id: '1', body_tr: 'ilk' },
        { id: '2', body_tr: 'ikinci' },
        { id: '3', body_tr: 'üçüncü' },
      ],
      log,
    );

    const result = await deliverOperatorNotes(db, async (text) =>
      text === 'ikinci' ? { ok: false, detail: 'http 429' } : { ok: true },
    );

    expect(result).toEqual({ claimed: 3, delivered: 2, failed: 1 });
    expect(log.map((c) => c.settled?.ok)).toEqual([true, false, true]);
  });
});

describe('fitting a note into a Telegram message', () => {
  it('leaves an ordinary note untouched', () => {
    expect(fitForTelegram('kısa')).toBe('kısa');
  });

  it('truncates rather than letting the message be refused', () => {
    // The morning digest grows with the source list. The day it crosses 4096
    // characters, an untruncated message stops arriving entirely - and the
    // absence of a daily report is exactly what nobody notices.
    const long = 'a'.repeat(5000);
    const fitted = fitForTelegram(long);
    expect(fitted.length).toBeLessThanOrEqual(4096);
    expect(fitted).toContain('kısaltıldı');
    // The top of the note is the part that says whether anything is broken.
    expect(fitted.startsWith('aaa')).toBe(true);
  });
});
