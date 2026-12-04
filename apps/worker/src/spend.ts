import {
  aiSpendState,
  raiseAlert,
  recordAiCall,
  resolveAlert,
  type AiCallRecord,
  type AiSpendState,
  type Database,
} from '@mr/db';

/**
 * Recording what a model call cost, and the one rule about what to do next.
 *
 * Its own module because both passes spend money - the Gazette pipeline and the
 * announcements pass, which is where the expensive sources are - and a rule
 * written twice is a rule that drifts. The database side is in
 * `packages/db/src/ai-spend.ts`; what lives here is the alarm policy.
 *
 * ## warn is a message, stop is a fuse
 *
 * This distinction is the whole design and it is easy to erode by accident. A
 * ceiling that stops summarising because the month got busy takes the product
 * away from the firm paying for it, for a reason that is our accounting rather
 * than their service - so `warn` raises an alarm and changes nothing at all.
 * `stop` is set where only a bug reaches: measured, the busiest real day cost
 * $1.37 and the worst plausible month is about $200, against a daily stop of $60
 * and a monthly stop of $600. A legitimate expensive month must never trip it.
 *
 * See migration 20260926140000 for the numbers and where they came from.
 */

export interface SpendDeps {
  db: Database;
  log: (event: Record<string, unknown>) => void;
  dryRun?: boolean | undefined;
}

export async function noteSpend(deps: SpendDeps, call: AiCallRecord): Promise<AiSpendState> {
  // A dry run makes real calls against a real key, so the money is real and is
  // recorded. What it does not do is write documents - and the ledger is not a
  // document, it is the invoice.
  const after = await recordAiCall(deps.db, call);
  const state = { ...(await aiSpendState(deps.db)), ...after };

  if (after.verdict === 'stop') {
    await raiseAlert(deps.db, {
      dedupeKey: 'ai:spend:stop',
      severity: 'p1',
      messageTr:
        `Model harcaması sigortayı attırdı: bugün $${after.todayUsd.toFixed(2)}, ` +
        `bu ay $${after.monthUsd.toFixed(2)}. Özetleme durdu. ` +
        'Bu seviyeye normal bir yoğunlukla değil, bir hatayla ulaşılır — ' +
        'npm run ops:status kaynak başına maliyeti gösterir. ' +
        'Okunmayan kalemler işaretli kaldı; sigorta sıfırlanınca baştan okunur.',
    });
  } else if (after.verdict === 'warn') {
    await raiseAlert(deps.db, {
      dedupeKey: 'ai:spend:warn',
      // p3 on purpose: nothing is broken and nothing has stopped. A number to
      // look at, raised at the severity of a number to look at.
      severity: 'p3',
      messageTr:
        `Model harcaması uyarı eşiğini geçti: bugün $${after.todayUsd.toFixed(2)}, ` +
        `bu ay $${after.monthUsd.toFixed(2)}. İş durmadı ve durmayacak — ` +
        'bu yalnızca bakılması gereken bir sayı. Eşikler app_settings tablosunda.',
    });
  } else {
    // Closed by the day the spending falls back under the line, because an alarm
    // only a person can close is one they stop reading.
    await resolveAlert(deps.db, 'ai:spend:warn', 'Model harcaması uyarı eşiğinin altında.');
  }

  deps.log({
    event: 'ai_call',
    kind: call.kind,
    model: call.model,
    costUsd: Number(call.costUsd.toFixed(6)),
    todayUsd: Number(after.todayUsd.toFixed(4)),
    verdict: after.verdict,
  });

  return state;
}
