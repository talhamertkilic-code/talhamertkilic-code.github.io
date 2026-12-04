import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { loadConfig } from '@mr/core';
import {
  acknowledgeKeyboard,
  acknowledgementBroadcast,
  answerCallbackQuery,
  formatAlert,
  getUpdates,
  parseAckCallback,
  parseChatIds,
  pressedBy,
  sendToAll,
} from '@mr/alerts';

/**
 * Setting up the operator alert channel, and proving it works.
 *
 *   npm run telegram:kur -w @mr/worker            # the bot, and who has written to it
 *   npm run telegram:kur -w @mr/worker -- --dene  # a test alert, and the button pressed
 *
 * The channel had never been switched on: the code was written and tested
 * against a fake Telegram, and `TELEGRAM_BOT_TOKEN` stayed empty, so every
 * alert the system raised was written to a table nobody reads. Finding the chat
 * ids used to mean pasting the bot token into a browser address bar - where it
 * lands in history and sync - and reading JSON by eye. This reads the token
 * from `.env` and never prints it.
 *
 * `--dene` sends a clearly marked test alert with the real formatting and the
 * real "✅ Üstlendim" button, waits two minutes for somebody to press it, and
 * tells the other phones who did - the whole loop an operator depends on at
 * three in the morning, run while it is still daytime. Nothing is written to
 * the database: the test alert is not an alert.
 */

const TELEGRAM = 'https://api.telegram.org';

const meSchema = z.object({
  ok: z.literal(true),
  result: z.object({ username: z.string(), first_name: z.string() }),
});

const messagesSchema = z.object({
  ok: z.literal(true),
  result: z.array(
    z.object({
      message: z
        .object({
          chat: z.object({
            id: z.number(),
            type: z.string(),
            first_name: z.string().optional(),
            username: z.string().optional(),
            title: z.string().optional(),
          }),
        })
        .optional(),
    }),
  ),
});

/**
 * The whole run, returning its exit code rather than calling `process.exit`.
 *
 * Exiting from inside it crashed Node on Windows - an assertion in libuv's
 * async handle teardown, because fetch still had sockets closing - and the
 * crash turned a successful run into a failed npm script.
 */
async function main(): Promise<number> {
  const config = loadConfig();
  const token = config.TELEGRAM_BOT_TOKEN;

  if (!token) {
    console.error(
      [
        'TELEGRAM_BOT_TOKEN boş.',
        '',
        '1. Telegram’da @BotFather’a /newbot yazın; ad: Mevzudar Alarm, kullanıcı adı: …_bot ile bitmeli.',
        '2. Verdiği token’ı .env dosyasında TELEGRAM_BOT_TOKEN= satırına yapıştırın (sohbete değil).',
        '3. Alarm alacak herkes bota Telegram’dan /start yazsın.',
        '4. Bu komutu yeniden çalıştırın.',
      ].join('\n'),
    );
    return 1;
  }

  // Who the bot is. A wrong or revoked token stops here, before anything else.
  const me = meSchema.safeParse(await (await fetch(`${TELEGRAM}/bot${token}/getMe`)).json());
  if (!me.success) {
    console.error('Token geçersiz ya da iptal edilmiş: Telegram botu tanımadı. BotFather’dan token’ı kontrol edin.');
    return 1;
  }
  console.log(`Bot: @${me.data.result.username} (${me.data.result.first_name})`);

  // Who has written to it. Not confirmed (no offset), so the worker's own
  // polling is unaffected; only messages are asked for, never their text.
  const updates = messagesSchema.parse(
    await (
      await fetch(`${TELEGRAM}/bot${token}/getUpdates`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ timeout: 0, allowed_updates: ['message'] }),
      })
    ).json(),
  );

  const chats = new Map<number, string>();
  for (const u of updates.result) {
    const chat = u.message?.chat;
    if (!chat) continue;
    // One chat per operator's phone. A group would let anyone in it press the
    // button, and the inbox only accepts presses from the configured chats.
    if (chat.type !== 'private') continue;
    chats.set(chat.id, chat.first_name ?? chat.username ?? String(chat.id));
  }

  const configured = parseChatIds(config.TELEGRAM_CHAT_IDS);

  if (chats.size === 0) {
    console.log('Bota henüz kimse yazmamış. Alarm alacak herkes bota /start yazsın, sonra yeniden çalıştırın.');
  } else {
    console.log('\nBota yazanlar:');
    for (const [id, name] of chats) {
      console.log(`  ${name}: ${id}${configured.includes(String(id)) ? '  (TELEGRAM_CHAT_IDS içinde)' : ''}`);
    }
    const missing = [...chats.keys()].map(String).filter((id) => !configured.includes(id));
    if (missing.length > 0) {
      console.log(`\n.env için:\nTELEGRAM_CHAT_IDS=${[...new Set([...configured, ...missing])].join(',')}`);
    }
  }

  if (!process.argv.includes('--dene')) return 0;

  /* ------------------------------ the test ------------------------------ */

  if (configured.length === 0) {
    console.error('\n--dene için önce TELEGRAM_CHAT_IDS doldurulmalı.');
    return 1;
  }

  const channel = { botToken: token, chatIds: configured };
  const alertId = randomUUID();
  const messageTr = 'DENEME — Telegram alarm kanalı kuruluyor. Gerçek bir arıza yok. Lütfen “Üstlendim”e basın.';

  const sent = await sendToAll(
    channel,
    formatAlert({ alertId, severity: 'p1', messageTr, runwayMinutes: null, occurrenceCount: 1, kind: 'first' }),
    { replyMarkup: acknowledgeKeyboard(alertId) },
  );
  for (const r of sent) console.log(`  ${r.chatId}: ${r.ok ? 'gönderildi' : `GÖNDERİLEMEDİ (${r.error})`}`);
  if (!sent.some((r) => r.ok)) return 1;

  console.log('\nDeneme alarmı gitti. İki dakika içinde bir telefonda “✅ Üstlendim”e basın…');

  const deadline = Date.now() + 120_000;
  let offset: number | undefined;
  while (Date.now() < deadline) {
    const batch = await getUpdates(channel, { offset, timeoutS: 20 });
    offset = batch.nextOffset ?? offset;
    for (const update of batch.updates) {
      const query = update.callback_query;
      if (!query?.data || parseAckCallback(query.data) !== alertId) continue;
      const fromChat = String(query.message?.chat.id ?? query.from.id);
      if (!configured.includes(fromChat)) {
        console.log(`  Listede olmayan bir sohbetten basıldı (${fromChat}) — gerçek kanal bunu reddeder.`);
        continue;
      }
      const name = pressedBy(query);
      await answerCallbackQuery(channel, query.id, 'Deneme: üstlendin ✅');
      const broadcast = acknowledgementBroadcast(configured, fromChat, name, messageTr);
      if (broadcast.chatIds.length > 0) {
        await sendToAll({ botToken: token, chatIds: [...broadcast.chatIds] }, broadcast.textTr);
      }
      // Confirm the press so the worker does not replay it later.
      if (offset !== undefined) await getUpdates(channel, { offset, timeoutS: 0 });
      console.log(
        broadcast.chatIds.length > 0
          ? `\n✅ ${name} bastı. Buton, cevap ve diğer telefonlara “üstlendi” duyurusu çalışıyor.`
          : `\n✅ ${name} bastı. Buton ve cevap çalışıyor. Tek telefon kayıtlı; “üstlendi” duyurusunun gideceği başka telefon yok.`,
      );
      return 0;
    }
  }

  console.log('\nİki dakikada basılmadı. Mesaj geldiyse kanal çalışıyor; butonu yeniden denemek için komutu tekrar çalıştırın.');
  return 2;
}

process.exitCode = await main();
