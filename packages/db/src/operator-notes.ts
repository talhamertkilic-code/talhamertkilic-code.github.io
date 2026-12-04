import { sql } from 'drizzle-orm';
import { loggableError } from '@mr/core';
import type { Database } from './client.js';

/**
 * The watchman's outbox.
 *
 * `app.watchdog_run` runs on pg_cron every ten minutes and, when the system is
 * not working, writes a note. It does not send it. Sending needs a network call
 * and a bot token, and the whole point of the watchman is that it keeps working
 * when the worker does not - so the note is recorded first and carried second.
 *
 * Carrying it is this file's job, and both long-lived processes do it. The
 * worker carries notes in the ordinary case; the API carries them when the
 * worker is the thing that died, which is the case the watchman exists for. A
 * note is claimed with FOR UPDATE SKIP LOCKED inside `app.claim_operator_notes`,
 * so the two couriers never duplicate a message on anybody's phone, and neither
 * one has to know the other exists.
 *
 * No tenant data passes through here. A note says whether the system is running
 * - source names, timestamps, counts - and nothing about any firm or client.
 */

export interface OperatorNote {
  id: string;
  bodyTr: string;
}

/** Telegram refuses a message over 4096 characters outright. */
const TELEGRAM_LIMIT = 4096;
const TRUNCATION_MARK = '\n\n[…kısaltıldı]';

/**
 * A note too long to send is still worth sending the top of.
 *
 * The morning digest grows with the number of sources, and the day it crosses
 * the limit is the day every report silently stops arriving. The first lines
 * are the ones that say whether anything is broken.
 */
export function fitForTelegram(body: string): string {
  if (body.length <= TELEGRAM_LIMIT) return body;
  return body.slice(0, TELEGRAM_LIMIT - TRUNCATION_MARK.length) + TRUNCATION_MARK;
}

/**
 * Take up to `limit` notes and mark them as ours.
 *
 * A claim expires: a process killed between claiming and sending must not take
 * the alarm to the grave with it, so after five minutes the note is available
 * again. `attempts` is what stops a permanently undeliverable note from being
 * retried forever.
 */
export async function claimOperatorNotes(db: Database, limit = 10): Promise<OperatorNote[]> {
  const rows = await db.execute<{ id: string; body_tr: string }>(
    sql`SELECT id, body_tr FROM app.claim_operator_notes(${limit})`,
  );
  return [...rows].map((row) => ({ id: String(row.id), bodyTr: row.body_tr }));
}

/** Record what happened to a note. A failed note is released for the next round. */
export async function settleOperatorNote(
  db: Database,
  id: string,
  ok: boolean,
  detail?: string,
): Promise<void> {
  await db.execute(
    sql`SELECT app.settle_operator_note(${id}::bigint, ${ok}, ${detail ?? null})`,
  );
}

export interface OperatorNoteCourierResult {
  claimed: number;
  delivered: number;
  failed: number;
}

/**
 * One pass of the courier.
 *
 * `send` is passed in rather than imported so that this module stays free of
 * the Telegram client - `packages/db` knows how to find a note, not how to
 * deliver one - and so a test can prove the retry behaviour without a network.
 *
 * A send that throws is treated as a failure, not an error: the loop runs on a
 * timer in a process whose real job is something else, and an unhandled
 * rejection there would take down the API.
 */
export async function deliverOperatorNotes(
  db: Database,
  send: (text: string) => Promise<{ ok: boolean; detail?: string | undefined }>,
  limit = 10,
): Promise<OperatorNoteCourierResult> {
  const notes = await claimOperatorNotes(db, limit);
  let delivered = 0;
  let failed = 0;

  for (const note of notes) {
    let outcome: { ok: boolean; detail?: string | undefined };
    try {
      outcome = await send(fitForTelegram(note.bodyTr));
    } catch (error) {
      // The detail is stored on the note and read by an operator later. A raw
      // message is the request that failed: for Telegram that is a URL with the
      // bot token in it, and for a query it is the parameters.
      outcome = { ok: false, detail: loggableError(error) };
    }

    await settleOperatorNote(db, note.id, outcome.ok, outcome.detail);
    if (outcome.ok) delivered += 1;
    else failed += 1;
  }

  return { claimed: notes.length, delivered, failed };
}

export interface OperatorNoteCourier {
  stop: () => void;
}

/**
 * Run the courier on a timer for as long as the process lives.
 *
 * Both the API and the worker start one. The interval is short enough that an
 * outage is on a phone within a minute and long enough that an idle system does
 * two trivial queries a minute between them - `app.claim_operator_notes` reads
 * a partial index of undelivered rows, which is almost always empty.
 *
 * `unref` matters: this timer must never be the reason a process refuses to
 * exit. Shutdown calls `stop` anyway, but a courier that keeps a dying API
 * alive turns a deploy into an incident.
 */
export function startOperatorNoteCourier(options: {
  db: Database;
  send: (text: string) => Promise<{ ok: boolean; detail?: string | undefined }>;
  intervalMs?: number;
  log?: (event: Record<string, unknown>) => void;
}): OperatorNoteCourier {
  let running = false;

  const tick = async (): Promise<void> => {
    // Overlapping passes would claim the same note twice once a send is slow.
    if (running) return;
    running = true;
    try {
      const result = await deliverOperatorNotes(options.db, options.send);
      if (result.claimed > 0) options.log?.({ event: 'operator-notes', ...result });
    } catch (error) {
      // The database being unreachable is not this loop's problem to solve, and
      // it is already the loudest fault there is.
      options.log?.({ event: 'operator-notes-failed', err: loggableError(error) });
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => void tick(), options.intervalMs ?? 60_000);
  timer.unref();
  void tick();

  return { stop: () => clearInterval(timer) };
}
