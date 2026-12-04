import { z } from 'zod';
import { raiseAlert, resolveAlert, sweepAll, unimplementedDatasets, type Database, type SweepResult } from '@mr/db';
import type { Handler } from '../consumer.js';

/**
 * The nightly retention sweep.
 *
 * KVKK requires personal data to go when the purpose it was collected for ends,
 * and the compliance file this product ships promises specific periods. Until
 * now those periods lived in a table nothing read - which is the worst version
 * of a retention policy, because it looks like a control and is a document.
 *
 * The handler is thin: `sweepAll` does the work, and what is left here is
 * deciding which outcomes a person needs to hear about. That decision is most of
 * the value. A sweep that alerts on everything gets muted; one that alerts on
 * nothing lets a broken sweep run for months while data ages past its period.
 */

const retentionPayloadSchema = z.object({
  job: z.literal('nightly').optional(),
  /** Report what would be removed without removing it. */
  dryRun: z.boolean().optional(),
});

export interface RetentionDeps {
  db: Database;
  log: (event: Record<string, unknown>) => void;
}

export function createRetentionHandler(deps: RetentionDeps): Handler {
  return async (message) => {
    const parsed = retentionPayloadSchema.safeParse(message.payload);
    if (!parsed.success) {
      return { ok: false, permanent: true, error: 'retention payload not understood' };
    }

    const dryRun = parsed.data.dryRun ?? false;
    const results = await sweepAll(deps.db, { dryRun });

    for (const result of results) {
      // Nothing to do is the ordinary case on most nights for most datasets;
      // logging it anyway would bury the lines that matter.
      if (result.affected === 0 && !result.skipped) continue;
      deps.log({ event: 'retention_swept', dryRun, ...result });
    }

    deps.log({
      event: 'retention_done',
      dryRun,
      datasets: results.length,
      affected: results.reduce((sum, r) => sum + r.affected, 0),
      protectedDatasets: results.filter((r) => r.skipped === 'protected').map((r) => r.dataset),
    });

    if (dryRun) return { ok: true };

    await alertOnGaps(deps, results);
    await alertOnBacklog(deps, results);
    return { ok: true };
  };
}

/**
 * A policy row with no sweep behind it.
 *
 * This is the gap that produced this whole module: a period written down, agreed
 * to, and enforced by nothing. Left unwatched it recurs the moment somebody adds
 * a policy row without the code to apply it - and it fails silently, because a
 * dataset that is never swept looks exactly like one with nothing to sweep.
 */
async function alertOnGaps(deps: RetentionDeps, results: readonly SweepResult[]): Promise<void> {
  const missing = unimplementedDatasets(results);
  // Closed by the run that finds nothing missing. An alert only a person can
  // close stays open after the gap is filled - measured: the note about five
  // datasets without code sat open for a day after all five had been written -
  // and an operator who learns that these do not close stops reading them.
  if (missing.length === 0) {
    await resolveAlert(
      deps.db,
      'retention:unimplemented',
      'Her saklama politikasının kodu var; süpürme hepsini çalıştırdı.',
    );
    return;
  }

  deps.log({ event: 'retention_policy_without_code', datasets: missing });
  await raiseAlert(deps.db, {
    dedupeKey: 'retention:unimplemented',
    severity: 'p2',
    messageTr:
      `Saklama politikası var ama kodu yok: ${missing.join(', ')}. ` +
      'Bu veri kümeleri için süre yazılı, uygulanmıyor — KVKK açısından ' +
      'saklama süresi dolmuş veri sistemde kalıyor demektir.',
  });
}

/**
 * A sweep that hits its cap every night is not keeping up.
 *
 * One capped run is normal - a backlog after a change of period, say. Repeated
 * ones mean data is aging past its retention faster than it is being removed,
 * and the cap that protects against a bad date calculation is now hiding a real
 * problem behind it.
 */
async function alertOnBacklog(deps: RetentionDeps, results: readonly SweepResult[]): Promise<void> {
  const capped = results.filter((r) => r.cappedOut).map((r) => r.dataset);
  if (capped.length === 0) {
    await resolveAlert(deps.db, 'retention:capped', 'Süpürme tavana çarpmadan bitti.');
    return;
  }

  deps.log({ event: 'retention_capped', datasets: capped });
  await raiseAlert(deps.db, {
    dedupeKey: 'retention:capped',
    // p3: today's sweep did its job, tomorrow's will do more. It matters only if
    // it keeps happening, and the occurrence count on the alert is what shows that.
    severity: 'p3',
    messageTr:
      `Saklama süpürmesi tavana çarptı: ${capped.join(', ')}. ` +
      'Bir gecelik birikim normaldir; her gece tekrarlıyorsa silme hızı veri ' +
      'birikme hızına yetişmiyor demektir ve tavan yükseltilmelidir.',
  });
}
