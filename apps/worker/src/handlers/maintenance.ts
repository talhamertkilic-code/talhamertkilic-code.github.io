import { sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  DEADLINE_EXTRACTOR_VERSION,
  LAW_REF_EXTRACTOR_VERSION,
  extractDeadlines,
  extractLawReferences,
  learnWindows,
  hoursCoveredOn,
  stillFound,
  type PublicationWindow,
} from '@mr/core';
import {
  backfillFirm,
  documentsToScan,
  documentsToScanForLaws,
  firmsAwaitingBackfill,
  keptDeadlinesToReread,
  listActiveSources,
  pendingDsrRequests,
  publicationObservations,
  raiseAlert,
  resolveAlert,
  saveLearnedWindow,
  settleKeptDeadlines,
  silentSources,
  storeDeadlines,
  storeLawRefs,
  type Database,
} from '@mr/db';
import type { Handler } from '../consumer.js';

/**
 * The two nightly and hourly jobs that keep the crawler honest.
 *
 * `learn-windows` measures when each institution actually publishes, so the
 * schedule tracks reality instead of decaying away from it. `silence-check`
 * notices when a source has stopped producing, which is the only way a broken
 * parser announces itself - it does not throw, it returns nothing.
 *
 * Both are ordinary queue jobs rather than logic inside a cron expression, for
 * the reason the migration gives: cron logic cannot be tested, does not show up
 * in a diff anyone reviews, and fails silently.
 */

export const maintenancePayloadSchema = z.object({
  job: z.enum([
    'learn-windows', 'silence-check', 'dsr-deadlines', 'expire-trials', 'extract-deadlines',
    'backfill-new-firms', 'extract-law-refs',
  ]),
});

export interface MaintenanceDeps {
  db: Database;
  log: (event: Record<string, unknown>) => void;
  /** Injected in tests; production wants the real clock. */
  now?: () => Date;
}

export function createLearnWindowsHandler(deps: MaintenanceDeps): Handler {
  return async () => {
    const sources = await listActiveSources(deps.db);
    let updated = 0;

    for (const source of sources) {
      const observations = await publicationObservations(deps.db, source.id);
      const learned = learnWindows(observations, source.scheduleSeed);

      // Nothing was learned - too few observations, or the same answer as last
      // time. Writing it anyway would churn updated_at and make the audit trail
      // say something changed when nothing did.
      if (sameWindows(learned, source.learnedWindow ?? source.scheduleSeed)) continue;

      await saveLearnedWindow(deps.db, source.id, learned);
      updated += 1;

      deps.log({
        event: 'window_learned',
        source: source.key,
        observations: observations.length,
        // The number worth watching. The learner caps a day at 14 hours, and a
        // source drifting towards that ceiling is a source whose publication
        // times we are not really modelling - which is a prompt to look, not an
        // alert.
        hoursOnBusiestDay: Math.max(...[0, 1, 2, 3, 4, 5, 6].map((d) => hoursCoveredOn(learned, d))),
        windows: learned,
      });
    }

    deps.log({ event: 'learn_windows_done', sources: sources.length, updated });
    return { ok: true };
  };
}

/**
 * Has a source stopped producing?
 *
 * The threshold is each source's own measured rhythm rather than a fixed number
 * of hours: a weekly bulletin and a daily gazette cannot share one, and a shared
 * threshold would page every weekend for the first while staying silent through
 * a week of breakage on the second.
 *
 * Severity follows how quiet it has gone. A source at three times its normal gap
 * may just be having a slow fortnight; one at six times is broken.
 */
export function createSilenceCheckHandler(deps: MaintenanceDeps): Handler {
  const now = deps.now ?? (() => new Date());

  return async () => {
    const silent = await silentSources(deps.db);
    const silentKeys = new Set(silent.map((s) => s.source_key));

    for (const source of silent) {
      // Null while a source has too few publication days to have a rhythm; the
      // detector then works to a flat three empty days (20260919200000).
      const gap = source.typical_gap_days === null ? null : Number(source.typical_gap_days);
      const ratio = gap !== null && gap > 0 ? source.quiet_days / gap : 0;

      await raiseAlert(deps.db, {
        // Stable across repeats: one problem is one alert, however many times the
        // hourly check sees it. The occurrence count carries the rest.
        dedupeKey: `${source.source_key}:silence`,
        severity: ratio >= 6 ? 'p1' : 'p2',
        // Days we looked, not days that passed: the weekend, the quiet hours and
        // our own outages are not the institution going quiet, and saying "three
        // days" about days nobody asked would send an operator after a fault
        // that is ours.
        messageTr:
          `${source.name_tr}: ${source.quiet_days} gündür bakıyoruz, yeni bir şey yok` +
          (gap === null ? '' : ` (normal aralık ~${gap.toFixed(1)} gün)`) +
          '. Ayrıştırıcı bozulmuş olabilir — kaynak sitesini elle kontrol edin.',
        sourceId: source.source_id,
      });
    }

    // A source that has started publishing again closes its own alert. An
    // operator who arrives to a board of stale alerts stops reading the board,
    // and then the real one is missed too.
    const active = await listActiveSources(deps.db);
    let resolved = 0;
    for (const source of active) {
      if (silentKeys.has(source.key)) continue;
      await resolveAlert(
        deps.db,
        `${source.key}:silence`,
        'Kaynak yeniden belge üretmeye başladı; otomatik kapatıldı.',
      );
      resolved += 1;
    }

    deps.log({
      event: 'silence_check_done',
      checkedAt: now().toISOString(),
      silent: silent.length,
      sources: silent.map((s) => s.source_key),
      resolvedIfRecovered: resolved,
    });
    return { ok: true };
  };
}

/**
 * The statutory clock on data-subject requests.
 *
 * KVKK gives thirty days to answer, and a deadline nobody watches is a deadline
 * that runs out. The alert is deliberately loud as the date approaches and
 * louder past it, because missing this one is not an outage the firm can explain
 * away - it is a breach with a named complainant attached.
 *
 * No personal data travels: the alert carries counts and a request id, and the
 * subject reference in the table is already a pseudonym.
 */
export function createDsrDeadlineHandler(deps: MaintenanceDeps): Handler {
  return async () => {
    const pending = await pendingDsrRequests(deps.db, { withinDays: 7 });
    const overdue = pending.filter((r) => r.overdue);

    if (pending.length === 0) {
      await resolveAlert(
        deps.db,
        'dsr:deadline',
        'Bekleyen ilgili kişi başvurusu kalmadı; otomatik kapatıldı.',
      );
      deps.log({ event: 'dsr_deadlines_clear' });
      return { ok: true };
    }

    await raiseAlert(deps.db, {
      dedupeKey: 'dsr:deadline',
      // Past the statutory deadline is a p1: the obligation is already broken
      // and every further day is worse. Approaching it is a p2 - actionable now,
      // not an emergency.
      severity: overdue.length > 0 ? 'p1' : 'p2',
      messageTr:
        overdue.length > 0
          ? `${overdue.length} ilgili kişi başvurusunun KVKK 30 günlük süresi DOLDU ` +
            `(toplam ${pending.length} bekleyen). Derhal cevaplanmalı.`
          : `${pending.length} ilgili kişi başvurusunun süresi 7 gün içinde doluyor.`,
    });

    deps.log({ event: 'dsr_deadlines', pending: pending.length, overdue: overdue.length });
    return { ok: true };
  };
}

/**
 * Moves lapsed trials from `trialing` to `expired`.
 *
 * Not what stops a lapsed trial working - `app.org_has_entitlement` checks the
 * period end itself, so access ends the second the clock passes it with nothing
 * scheduled to fail. What this buys is that the stored status stops lying: a
 * firm shown as "trialing" three weeks after it lapsed is a row that will
 * mislead whoever reads the table next, and `ops:status` reads it.
 *
 * The statement lives here rather than in the cron entry because a schedule
 * that carries logic cannot be tested and does not appear in a diff anybody
 * reviews. Cron enqueues; handlers decide.
 */
export function createExpireTrialsHandler(deps: MaintenanceDeps): Handler {
  return async () => {
    const rows = await deps.db.execute<{ org_id: string }>(sql`
      update subscriptions
         set status = 'expired', updated_at = now()
       where status = 'trialing'
         and current_period_end is not null
         and current_period_end <= now()
      returning org_id
    `);

    if (rows.length > 0) {
      // Identifiers only: which firms, never who signed them up.
      deps.log({ event: 'trials_expired', count: rows.length, orgIds: rows.map((r) => r.org_id) });
    }
    return { ok: true };
  };
}

/**
 * Read the dates out of documents the current reader has not been through.
 *
 * A job rather than a step in each pipeline, so every way a document arrives -
 * the Gazette, an announcement, an adapter not yet written - reaches the
 * calendar without remembering to, and so raising the reader's version re-reads
 * everything already stored. Bounded per run: the reader is cheap, but a
 * thousand documents after a version change should not hold the notify queue.
 */
export function createExtractDeadlinesHandler(deps: MaintenanceDeps, maxPerRun = 600): Handler {
  return async () => {
    let read = 0;
    let dated = 0;
    let dates = 0;

    while (read < maxPerRun) {
      const batch = await documentsToScan(deps.db, DEADLINE_EXTRACTOR_VERSION, Math.min(200, maxPerRun - read));
      if (batch.length === 0) break;

      for (const doc of batch) {
        const items = extractDeadlines(doc.bodyText, doc.publishedOn);
        await storeDeadlines(deps.db, doc.id, DEADLINE_EXTRACTOR_VERSION, items);
        read += 1;
        if (items.length > 0) {
          dated += 1;
          dates += items.length;
        }
      }
    }

    // Archived documents keep their entries' sentences and nothing else; the
    // newer reader judges the entries from those.
    let reread = 0;
    let withdrawn = 0;
    while (read + reread < maxPerRun) {
      const batch = await keptDeadlinesToReread(deps.db, DEADLINE_EXTRACTOR_VERSION, Math.min(200, maxPerRun - read - reread));
      if (batch.length === 0) break;

      for (const doc of batch) {
        const found = stillFound(doc.rows, doc.publishedOn);
        const keep = doc.rows.filter((_, i) => found[i]).map((r) => r.id);
        const drop = doc.rows.filter((_, i) => !found[i]).map((r) => r.id);
        await settleKeptDeadlines(deps.db, doc.documentId, DEADLINE_EXTRACTOR_VERSION, { keep, drop });
        reread += 1;
        withdrawn += drop.length;
      }
    }

    if (read > 0 || reread > 0) {
      deps.log({ event: 'deadlines_extracted', version: DEADLINE_EXTRACTOR_VERSION, read, dated, dates, reread, withdrawn });
    }
    return { ok: true };
  };
}

/**
 * Read which laws documents cite, for every document the current reader has
 * not been through - the backlog after a version change, and any document that
 * arrived by a path that did not read it on the way in.
 */
export function createExtractLawRefsHandler(deps: MaintenanceDeps, maxPerRun = 600): Handler {
  return async () => {
    let read = 0;
    let citing = 0;
    let restored = 0;

    while (read < maxPerRun) {
      const batch = await documentsToScanForLaws(deps.db, LAW_REF_EXTRACTOR_VERSION, Math.min(200, maxPerRun - read));
      if (batch.length === 0) break;
      for (const doc of batch) {
        const refs = extractLawReferences(doc.bodyText);
        const result = await storeLawRefs(deps.db, doc.id, LAW_REF_EXTRACTOR_VERSION, refs);
        read += 1;
        if (refs.length > 0) citing += 1;
        restored += result.restored;
      }
    }

    if (read > 0) {
      deps.log({ event: 'law_refs_extracted', version: LAW_REF_EXTRACTOR_VERSION, read, citing, restored });
    }
    return { ok: true };
  };
}

/**
 * Give every firm that has just signed up its last thirty days.
 *
 * Queued by app.sign_up the moment a firm is created, and every ten minutes by
 * the scheduler as a safety net. Reads which firms are waiting from the table,
 * so a lost message costs ten minutes rather than a firm's first day.
 */
export function createBackfillHandler(deps: MaintenanceDeps): Handler {
  return async () => {
    const firms = await firmsAwaitingBackfill(deps.db);
    for (const orgId of firms) {
      const result = await backfillFirm(deps.db, orgId);
      deps.log({ event: 'firm_backfilled', orgId, documents: result.documents, created: result.created });
    }
    return { ok: true };
  };
}

/** Routes the shared queue payload to whichever job it names. */
export function createMaintenanceHandler(
  deps: MaintenanceDeps,
  fallback: Handler,
): Handler {
  const jobs: Record<string, Handler> = {
    'learn-windows': createLearnWindowsHandler(deps),
    'silence-check': createSilenceCheckHandler(deps),
    'dsr-deadlines': createDsrDeadlineHandler(deps),
    'expire-trials': createExpireTrialsHandler(deps),
    'extract-deadlines': createExtractDeadlinesHandler(deps),
    'backfill-new-firms': createBackfillHandler(deps),
    'extract-law-refs': createExtractLawRefsHandler(deps),
  };

  return async (message) => {
    const parsed = maintenancePayloadSchema.safeParse(message.payload);
    if (!parsed.success) return fallback(message);

    const job = jobs[parsed.data.job];
    return job ? job(message) : fallback(message);
  };
}

/** Windows are small and order-stable, so a structural comparison is enough. */
function sameWindows(
  a: readonly PublicationWindow[],
  b: readonly PublicationWindow[],
): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
