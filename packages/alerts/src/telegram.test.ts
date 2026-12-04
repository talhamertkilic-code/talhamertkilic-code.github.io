import { describe, expect, it, vi } from 'vitest';
import { formatAlert, parseAckCallback, parseChatIds, sendToAll } from './telegram.js';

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
