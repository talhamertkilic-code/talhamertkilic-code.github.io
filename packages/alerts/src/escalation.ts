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
