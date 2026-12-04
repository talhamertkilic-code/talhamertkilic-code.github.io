import { describe, expect, it, vi } from 'vitest';
import {
  formatAlert,
  getUpdates,
  parseAckCallback,
  parseChatIds,
  pressedBy,
  sendToAll,
} from './telegram.js';

describe('parseChatIds', () => {
  it('reads a comma-separated list, one chat per phone', () => {
    expect(parseChatIds('111,222')).toEqual(['111', '222']);
  });

  it('tolerates spacing and trailing separators', () => {
    expect(parseChatIds(' 111 , 222 ,')).toEqual(['111', '222']);
  });

  it('returns nothing when unset', () => {
    expect(parseChatIds(undefined)).toEqual([]);
    expect(parseChatIds('')).toEqual([]);
  });
});

describe('formatAlert', () => {
  const base = {
    alertId: '7f3a1c22-0000-4000-8000-000000000001',
    severity: 'p1' as const,
    messageTr: 'Resmî Gazete: Erişim engellendi (403).',
    runwayMinutes: 0,
    occurrenceCount: 1,
    kind: 'first' as const,
  };

  it('leads with severity so a lock screen is enough', () => {
    expect(formatAlert(base).startsWith('🔴 P1')).toBe(true);
  });

  it('says plainly when the window is already open', () => {
    // "Fix it before the client notices" needs the deadline on the screen.
    expect(formatAlert(base)).toContain('AÇIK');
  });

  it('gives the remaining time when there is still some', () => {
    expect(formatAlert({ ...base, runwayMinutes: 45 })).toContain('~45 dk');
  });

  it('marks repeats so a second look is not mistaken for a second fault', () => {
    expect(formatAlert({ ...base, kind: 'repeat', occurrenceCount: 4 })).toContain('4. kez');
  });

  it('marks escalation', () => {
    expect(formatAlert({ ...base, severity: 'p2', kind: 'escalated' })).toContain('YÜKSELTİLDİ');
  });

  it('omits the deadline line for a source with no known window', () => {
    expect(formatAlert({ ...base, runwayMinutes: null })).not.toContain('⏰');
  });
});

describe('parseAckCallback', () => {
  it('accepts a well-formed acknowledgement', () => {
    expect(parseAckCallback('ack:7f3a1c22-0000-4000-8000-000000000001'))
      .toBe('7f3a1c22-0000-4000-8000-000000000001');
  });

  it('rejects anything else', () => {
    // Callback data arrives from Telegram and is attacker-influenceable, so it is
    // validated rather than trusted.
    expect(parseAckCallback('ack:../../etc/passwd')).toBeNull();
    expect(parseAckCallback('resolve:7f3a1c22-0000-4000-8000-000000000001')).toBeNull();
    expect(parseAckCallback('')).toBeNull();
  });
});

describe('sendToAll', () => {
  const config = { botToken: 'test-token', chatIds: ['111', '222'] };

  it('delivers to every operator phone', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true });
    const results = await sendToAll(config, 'merhaba', { fetchImpl: fetchImpl as unknown as typeof fetch });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(results.every((r) => r.ok)).toBe(true);
  });

  it('still reaches the second phone when the first fails', async () => {
    // One unreachable phone must not silence the other.
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce({ ok: true });

    const results = await sendToAll(config, 'merhaba', { fetchImpl: fetchImpl as unknown as typeof fetch });

    expect(results[0]).toMatchObject({ chatId: '111', ok: false });
    expect(results[1]).toMatchObject({ chatId: '222', ok: true });
  });

  it('reports a non-2xx response rather than treating it as delivered', async () => {
    // A channel that has quietly stopped working must be visible, not assumed.
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 403 });
    const results = await sendToAll(config, 'merhaba', { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(results[0]).toMatchObject({ ok: false, error: 'http 403' });
  });
});

describe('getUpdates', () => {
  function server(body: unknown, status = 200): typeof fetch {
    return (async () =>
      new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  }

  const press = (updateId: number, data: string) => ({
    update_id: updateId,
    callback_query: {
      id: 'cb-1',
      data,
      from: { id: 111, first_name: 'Talha' },
      message: { chat: { id: 111 } },
    },
  });

  const config = { botToken: 't', chatIds: ['111'] };

  it('returns the presses and the offset that confirms them', async () => {
    const batch = await getUpdates(config, {
      fetchImpl: server({ ok: true, result: [press(7, 'ack:x'), press(9, 'ack:y')] }),
    });

    expect(batch.updates).toHaveLength(2);
    expect(batch.nextOffset).toBe(10);
  });

  it('advances past updates it does not understand', async () => {
    // A stray "merhaba" to the bot that never gets confirmed would pin the
    // offset in place, and no button pressed after it would ever be read.
    const batch = await getUpdates(config, {
      fetchImpl: server({ ok: true, result: [{ update_id: 42 }] }),
    });

    expect(batch.updates).toHaveLength(1);
    expect(batch.updates[0]?.callback_query).toBeUndefined();
    expect(batch.nextOffset).toBe(43);
  });

  it('leaves the offset alone when nothing arrived', async () => {
    const batch = await getUpdates(config, { fetchImpl: server({ ok: true, result: [] }) });
    expect(batch.nextOffset).toBeUndefined();
  });

  it('asks only for button presses', async () => {
    // Asking for message updates too would mean holding whatever an operator
    // types at the bot, for no reason: we act on nothing else.
    let sent: Record<string, unknown> = {};
    const capture = (async (_url: string, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return new Response('{"ok":true,"result":[]}', { status: 200 });
    }) as unknown as typeof fetch;

    await getUpdates(config, { fetchImpl: capture, offset: 5 });

    expect(sent.allowed_updates).toEqual(['callback_query']);
    expect(sent.offset).toBe(5);
  });

  it('rejects a body that is not what Telegram promises', async () => {
    await expect(
      getUpdates(config, { fetchImpl: server({ ok: true, result: [{ nope: 1 }] }) }),
    ).rejects.toThrow();
  });

  it('throws on a transport failure rather than reporting an empty channel', async () => {
    // Silently returning no updates would look exactly like a quiet channel,
    // and the button would stop working with nothing said.
    await expect(getUpdates(config, { fetchImpl: server({}, 502) })).rejects.toThrow('502');
  });
});

describe('pressedBy', () => {
  const from = (over: Record<string, unknown>) => ({
    id: 'cb',
    from: { id: 111, ...over },
    data: 'ack:x',
  });

  it('prefers the name the other operators will recognise', () => {
    expect(pressedBy(from({ first_name: 'Talha', username: 'tmk' }))).toBe('Talha');
  });

  it('falls back to the username, then to the id', () => {
    expect(pressedBy(from({ username: 'tmk' }))).toBe('tmk');
    expect(pressedBy(from({}))).toBe('111');
  });
});
