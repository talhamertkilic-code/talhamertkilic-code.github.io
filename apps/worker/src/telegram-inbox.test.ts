import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@mr/db';
import { startTelegramInbox } from './telegram-inbox.js';
import type { ConsumerHandle } from './consumer.js';

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, acknowledgeAlert: vi.fn() };
});

async function ackStub(): Promise<ReturnType<typeof vi.fn>> {
  return ((await import('@mr/db')) as unknown as { acknowledgeAlert: ReturnType<typeof vi.fn> })
    .acknowledgeAlert;
}

const TELEGRAM = { botToken: 'test-token', chatIds: ['111', '222'] };
const ALERT_ID = '7f3a1c22-0000-4000-8000-000000000001';

interface Call {
  method: string;
  body: Record<string, unknown>;
}

/**
 * A Telegram that hands over one batch of presses and is then quiet.
 *
 * The quiet poll resolves after a few milliseconds rather than instantly, which
 * is what the real long poll does and what keeps the loop from spinning through
 * the test.
 */
function telegramServer(firstBatch: unknown[]): { fetchImpl: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  let polls = 0;

  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const method = String(url).split('/').pop() ?? '';
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    calls.push({ method, body });

    if (method === 'getUpdates') {
      polls += 1;
      if (polls === 1) {
        return new Response(JSON.stringify({ ok: true, result: firstBatch }), { status: 200 });
      }
      await new Promise((r) => setTimeout(r, 5));
      return new Response('{"ok":true,"result":[]}', { status: 200 });
    }

    return new Response('{"ok":true}', { status: 200 });
  }) as unknown as typeof fetch;

  return { fetchImpl, calls };
}

const press = (over: Record<string, unknown> = {}, chatId = 111) => ({
  update_id: 1,
  callback_query: {
    id: 'cb-1',
    data: `ack:${ALERT_ID}`,
    from: { id: chatId, first_name: 'Talha' },
    message: { chat: { id: chatId } },
    ...over,
  },
});

/** Waits for the loop to get somewhere, without guessing a sleep duration. */
async function until(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for the inbox');
    await new Promise((r) => setTimeout(r, 5));
  }
}

let handle: ConsumerHandle | null = null;
const logs: Record<string, unknown>[] = [];

function start(fetchImpl: typeof fetch): ConsumerHandle {
  handle = startTelegramInbox({
    db: {} as Database,
    telegram: TELEGRAM,
    log: (event) => logs.push(event),
    fetchImpl,
    pollTimeoutS: 0,
    errorBackoffMs: 5,
  });
  return handle;
}

beforeEach(() => {
  vi.clearAllMocks();
  logs.length = 0;
});

afterEach(async () => {
  handle?.stop();
  await handle?.done;
  handle = null;
});

describe('the button that did nothing', () => {
  /**
   * The gap this closes. Every alert carried "✅ Üstlendim" and no code read
   * presses, so a p1 repeated every five minutes forever and the only way to
   * stop it was to mute the chat - which is the one failure packages/alerts
   * names as worse than having no alerts at all.
   */
  it('takes the alert, answers the button, and tells the other phones', async () => {
    const ack = await ackStub();
    ack.mockResolvedValue({ didAcknowledge: true, messageTr: 'Resmî Gazete: 403.' });
    const { fetchImpl, calls } = telegramServer([press()]);

    start(fetchImpl);
    await until(() => calls.some((c) => c.method === 'sendMessage'));

    expect(ack).toHaveBeenCalledWith({}, ALERT_ID, 'Talha');

    const answered = calls.find((c) => c.method === 'answerCallbackQuery');
    expect(answered?.body.callback_query_id).toBe('cb-1');
    expect(String(answered?.body.text)).toContain('Üstlendiniz');

    // Everyone except the person who pressed it: without this, two operators
    // debug the same fault in parallel, or each assumes the other took it.
    const broadcasts = calls.filter((c) => c.method === 'sendMessage');
    expect(broadcasts.map((c) => c.body.chat_id)).toEqual(['222']);
    expect(String(broadcasts[0]?.body.text)).toContain('Talha üstlendi');
  });

  it('tells the second presser it is already taken, and tells nobody else', async () => {
    const ack = await ackStub();
    ack.mockResolvedValue({ didAcknowledge: false, messageTr: 'Resmî Gazete: 403.' });
    const { fetchImpl, calls } = telegramServer([press()]);

    start(fetchImpl);
    await until(() => calls.some((c) => c.method === 'answerCallbackQuery'));
    await new Promise((r) => setTimeout(r, 30));

    expect(String(calls.find((c) => c.method === 'answerCallbackQuery')?.body.text)).toContain(
      'zaten',
    );
    expect(calls.filter((c) => c.method === 'sendMessage')).toHaveLength(0);
  });

  it('says so when the alert is gone rather than leaving the button spinning', async () => {
    const ack = await ackStub();
    ack.mockResolvedValue(null);
    const { fetchImpl, calls } = telegramServer([press()]);

    start(fetchImpl);
    await until(() => calls.some((c) => c.method === 'answerCallbackQuery'));

    expect(String(calls.find((c) => c.method === 'answerCallbackQuery')?.body.text)).toContain(
      'kayıtlarda yok',
    );
  });
});

describe('what it refuses', () => {
  it('ignores a press from a chat that is not an operator', async () => {
    const ack = await ackStub();
    const { fetchImpl, calls } = telegramServer([press({}, 999)]);

    start(fetchImpl);
    await until(() => logs.some((l) => l.event === 'telegram_press_from_unknown_chat'));

    expect(ack).not.toHaveBeenCalled();
    expect(calls.some((c) => c.method === 'answerCallbackQuery')).toBe(false);
  });

  it('ignores callback data it did not write', async () => {
    const ack = await ackStub();
    const { fetchImpl } = telegramServer([press({ data: 'ack:../../etc/passwd' })]);

    start(fetchImpl);
    await until(() => logs.some((l) => l.event === 'telegram_press_unparsed'));

    expect(ack).not.toHaveBeenCalled();
  });
});

describe('staying alive', () => {
  it('keeps polling after one press blows up', async () => {
    // A press that throws must not stop the loop, and must not stop the offset
    // advancing either - it would be redelivered forever and no later press
    // would ever be read.
    const ack = await ackStub();
    ack.mockRejectedValue(new Error('database is down'));
    const { fetchImpl, calls } = telegramServer([press()]);

    start(fetchImpl);
    await until(() => logs.some((l) => l.event === 'telegram_press_failed'));
    await until(() => calls.filter((c) => c.method === 'getUpdates').length >= 3);
  });

  it('backs off instead of spinning when Telegram is unreachable', async () => {
    const failing = (async () => {
      throw new Error('ECONNRESET');
    }) as unknown as typeof fetch;

    start(failing);
    await until(() => logs.some((l) => l.event === 'telegram_poll_failed'));
  });

  it('stops without waiting out the poll', async () => {
    // Shutdown must not sit for half a minute on a quiet channel, so stopping
    // aborts the poll in flight rather than waiting for its timeout.
    const { fetchImpl } = telegramServer([]);
    const h = start(fetchImpl);
    await until(() => true);

    h.stop();
    const finished = await Promise.race([
      h.done.then(() => true),
      new Promise<boolean>((r) => setTimeout(() => r(false), 1000)),
    ]);

    expect(finished).toBe(true);
  });
});
