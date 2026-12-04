import {
  acknowledgementBroadcast,
  answerCallbackQuery,
  getUpdates,
  parseAckCallback,
  parseCommand,
  pressedBy,
  sendToAll,
  type TelegramConfig,
} from '@mr/alerts';
import { runCommand } from './operator-commands.js';
import { acknowledgeAlert, type Database } from '@mr/db';
import type { ConsumerHandle } from './consumer.js';

/**
 * Reading what operators press.
 *
 * Until this existed the "✅ Üstlendim" button on every alert did nothing: no
 * code read button presses and nothing ever wrote `acknowledged_at`, so a p1
 * repeated every five minutes indefinitely and the only way to stop it was to
 * mute the chat. packages/alerts says in its own comments that an operator who
 * mutes the channel is worse off than one with no alerts at all - and a button
 * that visibly does nothing is the fastest way to get there.
 *
 * A loop rather than a queue job, for two reasons. Telegram spins the button
 * until `answerCallbackQuery` arrives, so a two-minute tick would leave the
 * press looking unanswered exactly when someone is watching it. And `getUpdates`
 * is a single-reader protocol with a monotonic offset; expressing that as a
 * queue job would invite several workers to fight over the read position.
 *
 * Several replicas polling at once is not harmful, only wasteful: Telegram hands
 * each update to one caller, whichever gets it does the whole job, and taking an
 * alert twice changes nothing.
 */

export interface TelegramInboxOptions {
  db: Database;
  telegram: TelegramConfig;
  log: (event: Record<string, unknown>) => void;
  /** Injected in tests. Tests never reach api.telegram.org. */
  fetchImpl?: typeof fetch | undefined;
  /** Telegram's own wait. Short in tests, 25s in production. */
  pollTimeoutS?: number;
  /** How long to wait after a failed poll before trying again. */
  errorBackoffMs?: number;
}

export function startTelegramInbox(options: TelegramInboxOptions): ConsumerHandle {
  const { db, telegram, log } = options;
  const pollTimeoutS = options.pollTimeoutS ?? 25;
  const errorBackoffMs = options.errorBackoffMs ?? 15_000;

  let running = true;
  const aborter = new AbortController();

  /**
   * Where we have read to. Deliberately not persisted: Telegram keeps an
   * unconfirmed update for 24 hours and treats the next offset as the
   * acknowledgement, so the read position already lives on their side. A restart
   * replays what was unconfirmed, and replaying an acknowledgement is a no-op.
   */
  let offset: number | undefined;

  const done = (async () => {
    while (running) {
      let batch;
      try {
        batch = await getUpdates(telegram, {
          offset,
          timeoutS: pollTimeoutS,
          ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
          signal: aborter.signal,
        });
      } catch (error) {
        if (!running) break;
        // Telegram being unreachable must not spin: alerts still go out through
        // the push side, they just cannot be acknowledged until this recovers.
        log({ level: 'warn', event: 'telegram_poll_failed', error: String(error) });
        await sleep(errorBackoffMs);
        continue;
      }

      for (const update of batch.updates) {
        if (!running) break;
        try {
          await handlePress(update);
          await handleCommand(update);
        } catch (error) {
          // One malformed press must not stop the loop, and it must not stop the
          // offset from advancing either - otherwise it would be redelivered
          // forever and no later press would ever be read.
          log({ level: 'error', event: 'telegram_press_failed', error: String(error) });
        }
      }

      // Advances past everything in the batch, including updates we ignored. A
      // stray message to the bot that never gets confirmed would pin the offset
      // in place and silence every button after it.
      if (batch.nextOffset !== undefined) offset = batch.nextOffset;
    }
  })();

  /**
   * Text sent to the bot.
   *
   * The same loop as the buttons, because `getUpdates` is one stream and
   * splitting it across two readers would have them fighting over the offset.
   *
   * The chat id check is the whole of the authorisation, and it is here rather
   * than in the parser on purpose: a parser that also decides who may speak is
   * one somebody will reuse without the check. This bot can reach government
   * websites in our name, so an unknown chat gets silence - not an error, which
   * would confirm the bot exists to whoever is probing it.
   */
  async function handleCommand(update: Awaited<ReturnType<typeof getUpdates>>['updates'][number]) {
    const message = update.message;
    const command = parseCommand(message?.text);
    if (!command || !message) return;

    const fromChatId = String(message.chat?.id ?? '');
    if (!telegram.chatIds.includes(fromChatId)) {
      log({ level: 'warn', event: 'telegram_command_from_unknown_chat', chatId: fromChatId });
      return;
    }

    log({ event: 'telegram_command', kind: command.kind, chatId: fromChatId });

    let reply: string;
    try {
      reply = await runCommand({ db, log }, command);
    } catch (error) {
      // The operator asked a question and is owed an answer, even when the
      // answer is that we could not look it up.
      log({ level: 'error', event: 'telegram_command_failed', kind: command.kind, error: String(error) });
      reply = 'Bakamadım: veritabanına ulaşılamadı. Sistem tümden düşmüş olabilir.';
    }

    // Back to the one chat that asked, not to everybody: a status check is not
    // an alert, and waking the other operators for it is how a channel gets muted.
    await sendToAll(
      { botToken: telegram.botToken, chatIds: [fromChatId] },
      reply,
      { ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) },
    );
  }

  async function handlePress(update: Awaited<ReturnType<typeof getUpdates>>['updates'][number]) {
    const query = update.callback_query;
    if (!query?.data) return;

    const fromChatId = String(query.message?.chat.id ?? query.from.id);
    if (!telegram.chatIds.includes(fromChatId)) {
      // Only the configured operator chats can act on an alert. Buttons only
      // exist in messages we sent, so this should be unreachable - which is
      // exactly why it is worth saying out loud if it ever happens.
      log({ level: 'warn', event: 'telegram_press_from_unknown_chat', chatId: fromChatId });
      return;
    }

    const alertId = parseAckCallback(query.data);
    if (alertId === null) {
      log({ level: 'warn', event: 'telegram_press_unparsed', chatId: fromChatId });
      return;
    }

    const by = pressedBy(query);
    const result = await acknowledgeAlert(db, alertId, by);

    if (result === null) {
      await answerCallbackQuery(telegram, query.id, 'Bu alarm artık kayıtlarda yok.', {
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      });
      log({ level: 'warn', event: 'telegram_ack_unknown_alert', alertId });
      return;
    }

    await answerCallbackQuery(
      telegram,
      query.id,
      result.didAcknowledge ? 'Üstlendiniz. Tekrar bildirim gelmeyecek.' : 'Bu alarm zaten kapanmış ya da başkası üstlenmiş.',
      { ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) },
    );

    if (!result.didAcknowledge) {
      log({ level: 'info', event: 'telegram_ack_ignored', alertId, chatId: fromChatId });
      return;
    }

    // The other phones have to be told, or two people debug the same fault in
    // parallel - or worse, both assume the other took it.
    const broadcast = acknowledgementBroadcast(telegram.chatIds, fromChatId, by, result.messageTr);
    if (broadcast.chatIds.length > 0) {
      await sendToAll({ ...telegram, chatIds: [...broadcast.chatIds] }, broadcast.textTr, {
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      });
    }

    log({ event: 'operator_alert_acknowledged', alertId, chatId: fromChatId });
  }

  return {
    stop: () => {
      running = false;
      // Cuts the long poll short rather than waiting out its timeout, so
      // shutdown does not sit for half a minute on a quiet channel.
      aborter.abort();
    },
    done,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
