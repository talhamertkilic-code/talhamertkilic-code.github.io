import { z } from 'zod';

/**
 * Telegram delivery for operator alerts.
 *
 * Deliberately talks straight to api.telegram.org and touches nothing else: when
 * the database is the thing that broke, an alert path that needs the database
 * never leaves the building.
 */

export const telegramConfigSchema = z.object({
  botToken: z.string().min(1),
  /**
   * One chat per phone. Alerts go to every operator, and acknowledgement is
   * broadcast so two people never debug the same fault in parallel.
   */
  chatIds: z.array(z.string().min(1)).min(1),
});
export type TelegramConfig = z.infer<typeof telegramConfigSchema>;

/** Parses `TELEGRAM_CHAT_IDS=111,222` into a list. */
export function parseChatIds(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

const SEVERITY_PREFIX: Record<'p1' | 'p2' | 'p3', string> = {
  p1: '🔴 P1',
  p2: '🟠 P2',
  p3: '🟡 P3',
};

export interface AlertMessage {
  alertId: string;
  severity: 'p1' | 'p2' | 'p3';
  messageTr: string;
  /** Minutes until the firm expects this source's output; 0 = window already open. */
  runwayMinutes: number | null;
  occurrenceCount: number;
  kind: 'first' | 'repeat' | 'escalated';
}

/**
 * Compose the alert text.
 *
 * Written to be read at 3am on a lock screen: what broke, how long there is, and
 * whether this is new. Detail belongs in the console, not here.
 */
export function formatAlert(alert: AlertMessage): string {
  const lines: string[] = [];

  const prefix = SEVERITY_PREFIX[alert.severity];
  const tag =
    alert.kind === 'escalated' ? ' · YÜKSELTİLDİ'
    : alert.kind === 'repeat' ? ` · ${alert.occurrenceCount}. kez`
    : '';
  lines.push(`${prefix}${tag}`);
  lines.push('');
  lines.push(alert.messageTr);

  if (alert.runwayMinutes !== null) {
    lines.push('');
    lines.push(
      alert.runwayMinutes === 0
        ? '⏰ Yayın penceresi AÇIK — büro her an bakabilir.'
        : `⏰ Tahmini süre: ~${alert.runwayMinutes} dk.`,
    );
  }

  return lines.join('\n');
}

/**
 * Acknowledge button. Pressing it stops the repeats for everyone, and the
 * callback tells the other phones who took it.
 */
export function acknowledgeKeyboard(alertId: string): unknown {
  return {
    inline_keyboard: [[{ text: '✅ Üstlendim', callback_data: `ack:${alertId}` }]],
  };
}

export const ackCallbackSchema = z
  .string()
  .regex(/^ack:[0-9a-f-]{36}$/, 'unexpected callback payload');

/** Extracts the alert id from a button press, rejecting anything malformed. */
export function parseAckCallback(data: string): string | null {
  const parsed = ackCallbackSchema.safeParse(data);
  return parsed.success ? parsed.data.slice('ack:'.length) : null;
}

export interface SendResult {
  chatId: string;
  ok: boolean;
  error?: string;
}

/**
 * Send to every operator chat.
 *
 * Failures are collected rather than thrown: one unreachable phone must not stop
 * the other from being told. The caller records which chats actually received it
 * in `operator_alerts.channels_notified`, so a channel that has quietly stopped
 * working is visible instead of assumed.
 */
export async function sendToAll(
  config: TelegramConfig,
  text: string,
  options: { replyMarkup?: unknown; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<SendResult[]> {
  const doFetch = options.fetchImpl ?? fetch;
  const url = `https://api.telegram.org/bot${config.botToken}/sendMessage`;

  return Promise.all(
    config.chatIds.map(async (chatId): Promise<SendResult> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 10_000);
      try {
        const response = await doFetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            text,
            ...(options.replyMarkup ? { reply_markup: options.replyMarkup } : {}),
          }),
          signal: controller.signal,
        });
        return response.ok
          ? { chatId, ok: true }
          : { chatId, ok: false, error: `http ${response.status}` };
      } catch (error) {
        return { chatId, ok: false, error: error instanceof Error ? error.message : 'unknown' };
      } finally {
        clearTimeout(timer);
      }
    }),
  );
}
