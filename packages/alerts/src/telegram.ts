import { loggableError } from '@mr/core';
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
        // The bot token is in the URL this request went to, and a transport
        // error can carry the URL. What comes back here is stored on the
        // operator note and read later, so it is struck out first.
        return { chatId, ok: false, error: loggableError(error) };
      } finally {
        clearTimeout(timer);
      }
    }),
  );
}

/**
 * The other direction: reading what operators press.
 *
 * Long polling rather than a webhook, and not only because the domain is not
 * registered yet. A webhook needs a public URL that stays reachable, and the one
 * moment we most need the button to work is the moment our own infrastructure is
 * in trouble. `getUpdates` needs nothing but an outbound connection.
 *
 * Telegram holds an unconfirmed update for 24 hours and treats the next
 * `offset` as an acknowledgement, so the read position lives on their side and
 * we store nothing. A restart replays whatever was unconfirmed, which is
 * harmless: acknowledging an already-acknowledged alert changes nothing.
 */

const callbackQuerySchema = z.object({
  id: z.string(),
  data: z.string().optional(),
  from: z.object({
    id: z.number(),
    first_name: z.string().optional(),
    username: z.string().optional(),
  }),
  message: z
    .object({ chat: z.object({ id: z.number() }) })
    .optional(),
});

/**
 * A plain message to the bot.
 *
 * Only what a command needs: who said it, in which chat, and the text. Names,
 * photos and the rest of what Telegram sends are dropped at the boundary rather
 * than carried into the process - the less of a person's account we hold, the
 * less there is to spill (CLAUDE.md red line #6).
 */
const messageSchema = z.object({
  message_id: z.number().optional(),
  chat: z.object({ id: z.number() }),
  text: z.string().optional(),
});

const updateSchema = z.object({
  update_id: z.number(),
  callback_query: callbackQuerySchema.optional(),
  message: messageSchema.optional(),
});

const getUpdatesSchema = z.object({
  ok: z.boolean(),
  result: z.array(updateSchema).default([]),
});

export type TelegramUpdate = z.infer<typeof updateSchema>;

export interface UpdateBatch {
  updates: TelegramUpdate[];
  /**
   * What to pass next. Covers every update in the batch, not only the ones we
   * understood: a stray "merhaba" to the bot that never gets confirmed would
   * pin the offset in place and no button would ever be read again.
   */
  nextOffset: number | undefined;
}

/**
 * One long poll.
 *
 * `timeoutS` is Telegram's own wait, so an idle channel costs one held
 * connection rather than a request every second, and a press comes back within
 * about a second - which matters, because Telegram spins the button until
 * `answerCallbackQuery` arrives.
 */
export async function getUpdates(
  config: TelegramConfig,
  options: {
    offset?: number | undefined;
    timeoutS?: number;
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
  } = {},
): Promise<UpdateBatch> {
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutS = options.timeoutS ?? 25;
  const url = `https://api.telegram.org/bot${config.botToken}/getUpdates`;

  const response = await doFetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      timeout: timeoutS,
      // Only what we act on. Asking for message updates as well would mean
      // holding the text of anything an operator types at the bot.
      allowed_updates: ['callback_query'],
      ...(options.offset === undefined ? {} : { offset: options.offset }),
    }),
    ...(options.signal ? { signal: options.signal } : {}),
  });

  if (!response.ok) throw new Error(`getUpdates: http ${response.status}`);

  // Telegram is the outside world like any other: validated, never trusted.
  const body = getUpdatesSchema.parse(await response.json());
  const highest = body.result.reduce<number | undefined>(
    (max, u) => (max === undefined || u.update_id > max ? u.update_id : max),
    undefined,
  );

  return {
    updates: body.result,
    nextOffset: highest === undefined ? undefined : highest + 1,
  };
}

/**
 * Stop the button spinning, and say what happened.
 *
 * Failure here is logged and swallowed by the caller: the acknowledgement is
 * already recorded, and a lost toast is a cosmetic loss, not a correctness one.
 */
export async function answerCallbackQuery(
  config: TelegramConfig,
  callbackQueryId: string,
  text: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<boolean> {
  const doFetch = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 10_000);
  try {
    const response = await doFetch(
      `https://api.telegram.org/bot${config.botToken}/answerCallbackQuery`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ callback_query_id: callbackQueryId, text }),
        signal: controller.signal,
      },
    );
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Who pressed it, as a name an operator will recognise on the other phones.
 *
 * Not personal data leaving the building: it is one of our own operators, going
 * to our own operators, and "biri üstlendi" would defeat the purpose of saying
 * who has it.
 */
export function pressedBy(query: TelegramUpdate['callback_query']): string {
  if (!query) return 'bilinmeyen';
  return query.from.first_name ?? query.from.username ?? String(query.from.id);
}
