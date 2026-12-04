import { z } from 'zod';
import { openDraftIds, runFanout, type Database } from '@mr/db';
import type { Handler } from '../consumer.js';

/**
 * The fan-out queue: work out which of a firm's clients a new draft concerns.
 *
 * The handler is thin on purpose. Deciding lives in `selectRecipients` (pure,
 * in @mr/core) and the reading and writing live in `runFanout` (in @mr/db);
 * what is left here is turning an untrusted queue message into two identifiers
 * and turning the result into a retry decision.
 */

/**
 * Queue payloads are outside data and are validated like any other (CLAUDE.md
 * conventions). A malformed message is also the one shape of failure that
 * retrying cannot fix, so recognising it here is what keeps a bad message out of
 * the retry budget.
 *
 * Ids only: pgmq archives rather than deletes, so anything personal written into
 * a message outlives the row it came from (red line #9).
 */
const fanoutPayloadSchema = z.union([
  z.object({
    orgId: z.uuid(),
    draftId: z.uuid(),
  }),
  // The client list changed: every open draft of the firm is targeted again, so
  // a client added today is suggested for what is already waiting.
  z.object({
    retargetOrgId: z.uuid(),
  }),
]);

export function createFanoutHandler(
  db: Database,
  log: (event: Record<string, unknown>) => void,
): Handler {
  return async (message) => {
    const parsed = fanoutPayloadSchema.safeParse(message.payload);
    if (!parsed.success) {
      return {
        ok: false,
        permanent: true,
        error: `fanout payload is not {orgId, draftId} or {retargetOrgId}: ${parsed.error.issues
          .map((i) => `${i.path.join('.')} ${i.message}`)
          .join('; ')}`,
      };
    }

    if ('retargetOrgId' in parsed.data) {
      const orgId = parsed.data.retargetOrgId;
      const drafts = await openDraftIds(db, orgId);
      let suggested = 0;
      for (const id of drafts) {
        const result = await runFanout(db, orgId, id);
        suggested += result.suggested;
      }
      log({ event: 'fanout_retargeted', orgId, drafts: drafts.length, suggested });
      return { ok: true };
    }

    const { orgId, draftId } = parsed.data;
    const result = await runFanout(db, orgId, draftId);

    // Every outcome below is a success as far as the queue is concerned. A firm
    // without client delivery (a lapsed one) has no client list to match, and an
    // already-approved draft has a pinned one;
    // neither is an error, and retrying either would only repeat the same answer.
    log({
      event: 'fanout',
      draftId,
      outcome: result.outcome,
      considered: result.considered,
      suggested: result.suggested,
      skipped: result.skipped,
    });

    return { ok: true };
  };
}
