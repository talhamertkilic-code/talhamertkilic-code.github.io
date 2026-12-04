import { sql } from 'drizzle-orm';
import type { PublicationWindow } from '@mr/core';
import type { Database } from './client.js';

/**
 * Reads and writes for the crawl scheduler.
 *
 * Global data, so none of it goes through `withTenant`: the source catalogue,
 * the documents and the operator alerts are the same for every firm. The
 * decisions these functions feed - when to poll, whether a source has gone quiet
 * - are made by pure functions in @mr/core.
 */

export interface SourceForLearning {
  id: string;
  key: string;
  nameTr: string;
  scheduleSeed: PublicationWindow[];
  learnedWindow: PublicationWindow[] | null;
}

export async function listActiveSources(db: Database): Promise<SourceForLearning[]> {
  const rows = await db.execute<{
    id: string;
    key: string;
    name_tr: string;
    schedule_seed: unknown;
    learned_window: unknown;
  }>(sql`
    select id, key, name_tr, schedule_seed, learned_window
    from sources where status = 'active'
  `);

  return [...rows].map((r) => ({
    id: r.id,
    key: r.key,
    nameTr: r.name_tr,
    scheduleSeed: (r.schedule_seed ?? []) as PublicationWindow[],
    learnedWindow: (r.learned_window ?? null) as PublicationWindow[] | null,
  }));
}

/**
 * When this source's documents were actually published.
 *
 * Publication time, not the time we happened to look. Learning from our own
 * observation times would teach the crawler its own polling schedule - a loop
 * that narrows onto the hours it already visits and never discovers the ones it
 * is currently missing.
 */
export async function publicationObservations(
  db: Database,
  sourceId: string,
  days = 90,
): Promise<Date[]> {
  const rows = await db.execute<{ observed_at: string }>(sql`
    select observed_at from app.publication_observations(${sourceId}::uuid, ${days})
  `);
  return [...rows]
    .map((r) => new Date(r.observed_at))
    .filter((d) => !Number.isNaN(d.getTime()));
}

export async function saveLearnedWindow(
  db: Database,
  sourceId: string,
  windows: readonly PublicationWindow[],
): Promise<void> {
  await db.execute(sql`
    update sources
       set learned_window = ${JSON.stringify(windows)}::jsonb
     where id = ${sourceId}::uuid
  `);
}

export interface SilentSource extends Record<string, unknown> {
  source_id: string;
  source_key: string;
  name_tr: string;
  quiet_days: number;
  /** Null when the source has too few publication days to have a rhythm. */
  typical_gap_days: string | number | null;
  last_document_at: string;
}

/** Sources we have looked at, on days they gave us nothing new. */
export async function silentSources(db: Database): Promise<SilentSource[]> {
  const rows = await db.execute<SilentSource>(sql`select * from app.silent_sources()`);
  return [...rows];
}

export type AlertSeverity = 'p1' | 'p2' | 'p3';

/** Open an operator alert, or bump the open one. Deduplication happens in SQL. */
export async function raiseAlert(
  db: Database,
  input: {
    dedupeKey: string;
    severity: AlertSeverity;
    messageTr: string;
    sourceId?: string | null;
    runwayMinutes?: number | null;
  },
): Promise<string> {
  const rows = await db.execute<{ id: string }>(sql`
    select app.raise_alert(
      ${input.dedupeKey}, ${input.severity}::alert_severity, ${input.messageTr},
      ${input.sourceId ?? null}::uuid, ${input.runwayMinutes ?? null}
    ) as id
  `);
  const id = rows[0]?.id;
  if (!id) throw new Error('raise_alert returned no id');
  return id;
}

/**
 * Close an alert the system can see has fixed itself.
 *
 * Resolving automatically matters as much as raising: an operator who arrives to
 * a board of stale alerts stops reading the board, and then the real one is
 * missed too.
 */
export async function resolveAlert(
  db: Database,
  dedupeKey: string,
  noteTr: string,
): Promise<void> {
  await db.execute(sql`
    update operator_alerts
       set status = 'resolved', resolved_at = now(), resolution_note_tr = ${noteTr}
     where dedupe_key = ${dedupeKey} and status <> 'resolved'
  `);
}

/**
 * Close several alerts in one statement, for a path that runs on every pass: a
 * list read again closes whatever was open about it, and a statement per kind
 * of failure would be four round trips spent mostly on nothing.
 */
export async function resolveAlerts(
  db: Database,
  dedupeKeys: readonly string[],
  noteTr: string,
): Promise<void> {
  if (dedupeKeys.length === 0) return;
  await db.execute(sql`
    update operator_alerts
       set status = 'resolved', resolved_at = now(), resolution_note_tr = ${noteTr}
     where status <> 'resolved'
       and dedupe_key in (${sql.join(dedupeKeys.map((key) => sql`${key}`), sql`, `)})
  `);
}
