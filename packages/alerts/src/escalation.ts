/**
 * When to (re)send an operator alert.
 *
 * Telegram is our only channel, and on a silenced phone a single message is easy
 * to sleep through. So a p1 repeats until somebody acknowledges it - which is the
 * one thing Pushover would have given us that Telegram does not.
 *
 * The opposite failure matters just as much: an operator who mutes the chat
 * because it cried wolf is worse off than one with no alerts at all. Hence the
 * quiet tiers below, and hence p3 never interrupting anyone.
 */

export type Severity = 'p1' | 'p2' | 'p3';

export interface AlertState {
  severity: Severity;
  /** Has anyone taken it? Acknowledged alerts never repeat. */
  acknowledged: boolean;
  resolved: boolean;
  firstSeenAt: Date;
  /** Null when nothing has been sent for this alert yet. */
  lastNotifiedAt: Date | null;
  /** How many times we have already pushed this to Telegram. */
  notificationCount: number;
}

export type SendDecision =
  | { send: false; reason: 'acknowledged' | 'resolved' | 'too_soon' | 'digest_only' }
  | { send: true; kind: 'first' | 'repeat' | 'escalated' };

/**
 * Repeat interval for an unacknowledged p1, widening over time.
 *
 * The first hour is aggressive because that is when the publication window is
 * usually still open and the problem is still cheap to fix. After that the
 * problem is no longer a surprise, and hammering the channel only trains people
 * to ignore it.
 */
export function p1RepeatIntervalMs(notificationCount: number): number {
  if (notificationCount < 6) return 5 * 60_000;   // first ~30 min: every 5 min
  if (notificationCount < 12) return 10 * 60_000; // next ~1 h: every 10 min
  return 30 * 60_000;                             // thereafter: every 30 min
}

/** p2 is "look now", not "wake up": one nudge, then a reminder an hour later. */
const P2_REPEAT_MS = 60 * 60_000;

export function decideSend(state: AlertState, now: Date): SendDecision {
  if (state.resolved) return { send: false, reason: 'resolved' };
  // Someone has taken it. Silence is the reward for acknowledging.
  if (state.acknowledged) return { send: false, reason: 'acknowledged' };

  if (state.lastNotifiedAt === null) {
    // p3 is digest material; it should never interrupt anyone on its own.
    if (state.severity === 'p3') return { send: false, reason: 'digest_only' };
    return { send: true, kind: 'first' };
  }

  if (state.severity === 'p3') return { send: false, reason: 'digest_only' };

  const elapsed = now.getTime() - state.lastNotifiedAt.getTime();
  const interval =
    state.severity === 'p1' ? p1RepeatIntervalMs(state.notificationCount) : P2_REPEAT_MS;

  if (elapsed < interval) return { send: false, reason: 'too_soon' };

  // A p2 that nobody has touched for an hour is no longer merely informational.
  if (state.severity === 'p2' && state.notificationCount >= 2) {
    return { send: true, kind: 'escalated' };
  }
  return { send: true, kind: 'repeat' };
}

/**
 * Alerts go to more than one phone, so acknowledgement has to be broadcast.
 *
 * Without this, two people both start debugging the same broken parser, or -
 * worse - both assume the other took it. The follow-up names who has it.
 */
export interface AcknowledgementBroadcast {
  /** Chats to tell, i.e. everyone except the person who pressed the button. */
  chatIds: readonly string[];
  textTr: string;
}

export function acknowledgementBroadcast(
  allChatIds: readonly string[],
  acknowledgedByChatId: string,
  acknowledgedByName: string,
  alertMessageTr: string,
): AcknowledgementBroadcast {
  return {
    chatIds: allChatIds.filter((id) => id !== acknowledgedByChatId),
    textTr: `✅ ${acknowledgedByName} üstlendi — tekrar bildirim gönderilmeyecek.\n\n${alertMessageTr}`,
  };
}

/** Closing the loop matters too: silence after an alert is indistinguishable from a dead system. */
export function resolutionBroadcast(
  allChatIds: readonly string[],
  alertMessageTr: string,
  resolvedByName: string,
  durationMinutes: number,
): AcknowledgementBroadcast {
  return {
    chatIds: allChatIds,
    textTr: `🟢 Çözüldü (${resolvedByName}, ${durationMinutes} dk sürdü).\n\n${alertMessageTr}`,
  };
}

/**
 * The daily p3 digest.
 *
 * `decideSend` refuses to push a p3 on its own - it is explicitly not worth
 * interrupting anyone for - and until this existed nothing collected them
 * either. So every p3 was computed, written to `operator_alerts`, and delivered
 * to nobody: the retention sweep hitting its cap, and the alert packages/fetcher
 * raises when a source falls back to a degraded route, whose own comment says we
 * still need to know today.
 *
 * What makes a p3 matter is repetition, so the digest leads with that rather
 * than with the message: one night at the retention cap is normal, four nights
 * running means deletion is losing to accumulation.
 */
export interface DigestAlert {
  messageTr: string;
  occurrenceCount: number;
  firstSeenAt: Date;
}

/**
 * Returns null when there is nothing to report.
 *
 * A daily message saying nothing happened is how a channel becomes wallpaper,
 * and the thing it would prove - that we are still alive - is the dead man's
 * switch's job, which is outside the system and does not depend on us being
 * well enough to write it.
 */
export function formatP3Digest(alerts: readonly DigestAlert[], now: Date): string | null {
  if (alerts.length === 0) return null;

  const lines = [`🟡 Günlük P3 özeti — ${alerts.length} açık uyarı`, ''];

  for (const alert of alerts) {
    const days = Math.floor((now.getTime() - alert.firstSeenAt.getTime()) / 86_400_000);
    const age =
      alert.occurrenceCount > 1 ? `${alert.occurrenceCount} kez`
      : days >= 1 ? `${days} gündür`
      : 'bugün';
    lines.push(`• ${alert.messageTr} (${age})`);
  }

  lines.push('');
  lines.push('P3 kesintiye değmez; tekrar ederse değer.');
  return lines.join('\n');
}
