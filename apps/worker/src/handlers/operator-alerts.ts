import { z } from 'zod';
import {
  acknowledgeKeyboard,
  decideSend,
  formatAlert,
  resolutionBroadcast,
  sendToAll,
  type TelegramConfig,
} from '@mr/alerts';
import { claimResolvedAlerts, openAlerts, recordAlertNotified, type Database } from '@mr/db';
import type { Handler } from '../consumer.js';

/**
 * Pushing operator alerts to the people who can do something about them.
 *
 * This is the wire that was never connected. `packages/alerts` has existed for
 * days - severity formatting written to be read at 3am on a lock screen, a
 * repeat schedule that widens over time, an acknowledgement keyboard, broadcast
 * on resolve, all under test - and nothing imported it. `app.raise_alert` wrote
 * rows and no code ever read them.
 *
 * So the component whose job is to say that everything else broke was itself
 * broken, in the quietest way available: the table filled up, every check
 * passed, and nobody was told anything. It is the failure the whole system is
 * built to avoid, sitting in the part meant to report it.
 *
 * Deliberately talks straight to Telegram and touches the database only to read
 * what is open and to record what went out. When the thing that broke *is* the
 * database, an alert path that needs more of it never leaves the building.
 */

const payloadSchema = z.object({ job: z.literal('operator-alerts') });

export interface OperatorAlertDeps {
  db: Database;
  /**
   * Null when no channel is configured, which is a valid way to run a
   * development box and a serious thing to do in production: alerts still
   * accumulate, and nobody hears them. The handler says so out loud once per
   * pass rather than failing.
   */
  telegram: TelegramConfig | null;
  log: (event: Record<string, unknown>) => void;
  /** Injected in tests. Tests never reach api.telegram.org. */
  fetchImpl?: typeof fetch | undefined;
  now?: (() => Date) | undefined;
}

export function createOperatorAlertHandler(deps: OperatorAlertDeps, fallback: Handler): Handler {
  return async (message) => {
    const parsed = payloadSchema.safeParse(message.payload);
    // The notify queue carries several jobs; anything else belongs to a sibling.
    if (!parsed.success) return fallback(message);

    if (!deps.telegram) {
      // A log line rather than an alert, because raising an alert about the
      // alert channel being missing would be a message nobody can receive.
      deps.log({ event: 'operator_alerts_skipped', reason: 'telegram_not_configured' });
      return { ok: true };
    }

    const now = (deps.now ?? (() => new Date()))();
    const open = await openAlerts(deps.db);

    let sent = 0;
    let suppressed = 0;

    for (const alert of open) {
      // The repeat schedule lives in a pure function, not in a WHERE clause: it
      // widens over time, and expressing that in SQL would be a second copy of a
      // rule that is already written and tested.
      const decision = decideSend(
        {
          severity: alert.severity,
          acknowledged: alert.acknowledged,
          resolved: alert.resolved,
          firstSeenAt: alert.firstSeenAt,
          lastNotifiedAt: alert.lastNotifiedAt,
          notificationCount: alert.notificationCount,
        },
        now,
      );

      if (!decision.send) {
        suppressed += 1;
        continue;
      }

      const text = formatAlert({
        alertId: alert.id,
        severity: alert.severity,
        messageTr: alert.messageTr,
        runwayMinutes: alert.runwayMinutes,
        occurrenceCount: alert.occurrenceCount,
        kind: decision.kind,
      });

      const results = await sendToAll(deps.telegram, text, {
        replyMarkup: acknowledgeKeyboard(alert.id),
        ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      });

      const delivered = results.filter((r) => r.ok).map((r) => `telegram:${r.chatId}`);
      const failed = results.filter((r) => !r.ok);

      if (delivered.length > 0) {
        // Only what actually arrived. Recording an attempt as a delivery would
        // make a channel that has quietly stopped working invisible - and the
        // count feeds the repeat schedule, so it would also space out the
        // retries of an alert nobody has seen.
        await recordAlertNotified(deps.db, alert.id, delivered);
        sent += 1;
      }

      if (failed.length > 0) {
        deps.log({
          event: 'operator_alert_send_failed',
          alertId: alert.id,
          severity: alert.severity,
          // Chat ids, not the message: the alert text can name a firm.
          failed: failed.map((r) => ({ chatId: r.chatId, error: r.error })),
        });
      }
    }

    // Closing the loop. An operator who got twelve messages about Resmî Gazete
    // and then nothing cannot tell "fixed" from "the alerting died too", so the
    // ending is sent as deliberately as the start. Only for alerts that were
    // actually pushed to somebody - the silence check closes an alert for every
    // healthy source on every pass, and announcing those would be a stream of
    // good news about problems nobody had heard of.
    const closed = await claimResolvedAlerts(deps.db);
    for (const notice of closed) {
      const broadcast = resolutionBroadcast(
        deps.telegram.chatIds,
        notice.messageTr,
        notice.closedBy,
        notice.durationMinutes,
      );
      await sendToAll(deps.telegram, broadcast.textTr, {
        ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      });
    }

    deps.log({
      event: 'operator_alerts_pushed',
      open: open.length,
      sent,
      suppressed,
      closed: closed.length,
    });
    // The job succeeded even when individual sends did not. Retrying the whole
    // batch would re-send everything that did work, and the next tick is two
    // minutes away.
    return { ok: true };
  };
}
