import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@mr/db';
import { createOperatorAlertHandler, type OperatorAlertDeps } from './operator-alerts.js';
import type { Handler, QueueMessage } from '../consumer.js';

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    openAlerts: vi.fn(),
    openP3Alerts: vi.fn(),
    recordAlertNotified: vi.fn(),
    claimResolvedAlerts: vi.fn(),
  };
});

type Mock = ReturnType<typeof vi.fn>;

async function stubs(): Promise<{
  openAlerts: Mock;
  openP3Alerts: Mock;
  recordAlertNotified: Mock;
  claimResolvedAlerts: Mock;
}> {
  return (await import('@mr/db')) as unknown as {
    openAlerts: Mock;
    openP3Alerts: Mock;
    recordAlertNotified: Mock;
    claimResolvedAlerts: Mock;
  };
}

const message = (payload: Record<string, unknown>): QueueMessage => ({
  msgId: 1,
  readCount: 1,
  enqueuedAt: new Date(),
  payload,
});

const fallback: Handler = async () => ({ ok: false, error: 'fell through' });

const NOW = new Date('2026-09-10T09:00:00Z');

/** A fake Telegram that records what was posted and to whom. */
function telegramServer(outcome: 'ok' | 'fail' | 'mixed', posted: unknown[]): typeof fetch {
  let n = 0;
  return (async (_url: string | URL | Request, init?: RequestInit) => {
    posted.push(JSON.parse(String(init?.body ?? '{}')));
    n += 1;
    const ok = outcome === 'ok' || (outcome === 'mixed' && n === 1);
    return new Response(ok ? '{"ok":true}' : '{"ok":false}', { status: ok ? 200 : 403 });
  }) as unknown as typeof fetch;
}

function deps(over: Partial<OperatorAlertDeps> = {}): OperatorAlertDeps {
  return {
    db: {} as Database,
    telegram: { botToken: 'test-token', chatIds: ['111', '222'] },
    log: () => {},
    now: () => NOW,
    ...over,
  };
}

const p1 = {
  id: 'a-1',
  dedupeKey: 'resmi-gazete:silent',
  severity: 'p1' as const,
  messageTr: 'Resmî Gazete sekiz saattir cevap vermiyor.',
  runwayMinutes: 45,
  occurrenceCount: 3,
  firstSeenAt: new Date('2026-09-10T08:00:00Z'),
  acknowledged: false,
  resolved: false,
  lastNotifiedAt: null,
  notificationCount: 0,
};

beforeEach(async () => {
  vi.clearAllMocks();
  const s = await stubs();
  s.openAlerts.mockResolvedValue([]);
  s.openP3Alerts.mockResolvedValue([]);
  s.claimResolvedAlerts.mockResolvedValue([]);
});

describe('pushing what nobody was reading', () => {
  /**
   * The gap this closes. `packages/alerts` was written, tested and imported by
   * nobody, so `app.raise_alert` filled a table and told no one - the component
   * whose job is to report every other failure, failing in the quietest way
   * available.
   */
  it('sends an open alert to every operator chat', async () => {
    const s = await stubs();
    s.openAlerts.mockResolvedValue([p1]);
    const posted: unknown[] = [];

    const result = await createOperatorAlertHandler(
      deps({ fetchImpl: telegramServer('ok', posted) }),
      fallback,
    )(message({ job: 'operator-alerts' }));

    expect(result).toEqual({ ok: true });
    expect(posted).toHaveLength(2);
    expect((posted[0] as { chat_id: string }).chat_id).toBe('111');
  });

  it('records only the chats that actually received it', async () => {
    const s = await stubs();
    s.openAlerts.mockResolvedValue([p1]);

    await createOperatorAlertHandler(
      deps({ fetchImpl: telegramServer('mixed', []) }),
      fallback,
    )(message({ job: 'operator-alerts' }));

    expect(s.recordAlertNotified).toHaveBeenCalledWith({}, 'a-1', ['telegram:111']);
  });

  /**
   * Recording an attempt as a delivery would hide a chat that has quietly
   * stopped working - and the count feeds the repeat schedule, so it would also
   * space out the retries of an alert nobody has seen.
   */
  it('records nothing when no chat could be reached', async () => {
    const s = await stubs();
    s.openAlerts.mockResolvedValue([p1]);

    await createOperatorAlertHandler(
      deps({ fetchImpl: telegramServer('fail', []) }),
      fallback,
    )(message({ job: 'operator-alerts' }));

    expect(s.recordAlertNotified).not.toHaveBeenCalled();
  });

  /** Silence is the reward for acknowledging: somebody has taken it. */
  it('says nothing about an alert somebody has acknowledged', async () => {
    const s = await stubs();
    s.openAlerts.mockResolvedValue([{ ...p1, acknowledged: true, notificationCount: 1 }]);
    const posted: unknown[] = [];

    await createOperatorAlertHandler(
      deps({ fetchImpl: telegramServer('ok', posted) }),
      fallback,
    )(message({ job: 'operator-alerts' }));

    expect(posted).toHaveLength(0);
  });

  /**
   * The repeat schedule is a pure function rather than a WHERE clause, because
   * it widens over time and a second copy in SQL would be a second thing to keep
   * right. A p1 sent four minutes ago is not due again yet.
   */
  it('does not repeat a p1 before its interval has passed', async () => {
    const s = await stubs();
    s.openAlerts.mockResolvedValue([
      { ...p1, lastNotifiedAt: new Date('2026-09-10T08:56:00Z'), notificationCount: 1 },
    ]);
    const posted: unknown[] = [];

    await createOperatorAlertHandler(
      deps({ fetchImpl: telegramServer('ok', posted) }),
      fallback,
    )(message({ job: 'operator-alerts' }));

    expect(posted).toHaveLength(0);
  });

  it('repeats a p1 once the interval has passed', async () => {
    const s = await stubs();
    s.openAlerts.mockResolvedValue([
      { ...p1, lastNotifiedAt: new Date('2026-09-10T08:50:00Z'), notificationCount: 1 },
    ]);
    const posted: unknown[] = [];

    await createOperatorAlertHandler(
      deps({ fetchImpl: telegramServer('ok', posted) }),
      fallback,
    )(message({ job: 'operator-alerts' }));

    expect(posted.length).toBeGreaterThan(0);
  });

  /**
   * The whole batch is one job. Retrying it because one chat refused would
   * re-send everything that did work, and the next tick is two minutes away.
   */
  it('reports success even when a send failed', async () => {
    const s = await stubs();
    s.openAlerts.mockResolvedValue([p1]);

    const result = await createOperatorAlertHandler(
      deps({ fetchImpl: telegramServer('fail', []) }),
      fallback,
    )(message({ job: 'operator-alerts' }));

    expect(result).toEqual({ ok: true });
  });

  it('hands a payload it does not recognise to the next handler', async () => {
    const s = await stubs();

    const result = await createOperatorAlertHandler(deps(), fallback)(
      message({ job: 'pending-drafts' }),
    );

    expect(result).toEqual({ ok: false, error: 'fell through' });
    expect(s.openAlerts).not.toHaveBeenCalled();
  });

  /**
   * A log line, not an alert. Raising an alert about the alert channel being
   * missing would be a message nobody can receive.
   */
  it('says so plainly when there is nowhere to send', async () => {
    const s = await stubs();
    const logged: Record<string, unknown>[] = [];

    const result = await createOperatorAlertHandler(
      deps({ telegram: null, log: (e) => logged.push(e) }),
      fallback,
    )(message({ job: 'operator-alerts' }));

    expect(result).toEqual({ ok: true });
    expect(logged[0]).toMatchObject({ reason: 'telegram_not_configured' });
    expect(s.openAlerts).not.toHaveBeenCalled();
  });

  /** The alert text can name a firm; a failure log carries chat ids only. */
  it('does not put the alert text in the failure log', async () => {
    const s = await stubs();
    s.openAlerts.mockResolvedValue([p1]);
    const logged: Record<string, unknown>[] = [];

    await createOperatorAlertHandler(
      deps({ fetchImpl: telegramServer('fail', []), log: (e) => logged.push(e) }),
      fallback,
    )(message({ job: 'operator-alerts' }));

    expect(JSON.stringify(logged)).not.toContain('Resmî Gazete sekiz saattir');
  });

  /** An urgent alert carries how long there is before the firm expects output. */
  it('puts the runway in the message, since that is what decides what to do', async () => {
    const s = await stubs();
    s.openAlerts.mockResolvedValue([p1]);
    const posted: unknown[] = [];

    await createOperatorAlertHandler(
      deps({ fetchImpl: telegramServer('ok', posted) }),
      fallback,
    )(message({ job: 'operator-alerts' }));

    expect(String((posted[0] as { text: string }).text)).toContain('45');
  });
});

/**
 * The other half of closing the loop. An operator who got twelve messages about
 * Resmî Gazete and then nothing cannot tell "fixed" from "the alerting died
 * too", so the ending is sent as deliberately as the start.
 */
describe('telling people it is over', () => {
  const closed = {
    id: 'a-9',
    messageTr: 'Resmî Gazete sekiz saattir cevap vermiyor.',
    closedBy: 'sistem',
    durationMinutes: 37,
  };

  it('announces a resolved alert to every operator chat', async () => {
    const s = await stubs();
    s.claimResolvedAlerts.mockResolvedValue([closed]);
    const posted: unknown[] = [];

    await createOperatorAlertHandler(
      deps({ fetchImpl: telegramServer('ok', posted) }),
      fallback,
    )(message({ job: 'operator-alerts' }));

    expect(posted).toHaveLength(2);
    const text = String((posted[0] as { text: string }).text);
    expect(text).toContain('Çözüldü');
    expect(text).toContain('37 dk');
  });

  /**
   * The silence check closes an alert for every healthy source on every pass.
   * Announcing those would be a stream of good news about problems nobody had
   * heard of - which is how a channel gets muted just as surely as noise does.
   * The filter lives in claimResolvedAlerts; this only proves nothing is sent
   * when it hands back nothing.
   */
  it('says nothing when no closure is owed', async () => {
    const posted: unknown[] = [];

    await createOperatorAlertHandler(
      deps({ fetchImpl: telegramServer('ok', posted) }),
      fallback,
    )(message({ job: 'operator-alerts' }));

    expect(posted).toHaveLength(0);
  });

  it('does not go looking for closures when there is nowhere to send', async () => {
    const s = await stubs();

    await createOperatorAlertHandler(deps({ telegram: null }), fallback)(
      message({ job: 'operator-alerts' }),
    );

    expect(s.claimResolvedAlerts).not.toHaveBeenCalled();
  });
});

/**
 * p3 had no way out at all. decideSend refuses to push one - it is explicitly
 * not worth interrupting anyone for - and nothing collected them either, so
 * every p3 was computed, written to the table and delivered to nobody. Two real
 * producers were feeding it: the retention sweep at its cap, and a source
 * running on a degraded fallback route.
 */
describe('the daily p3 digest', () => {
  const p3 = {
    ...p1,
    id: 'a-3',
    severity: 'p3' as const,
    messageTr: 'Saklama süpürmesi tavana çarptı: audit_log.',
    occurrenceCount: 4,
  };

  it('gathers the open p3 alerts into one message per chat', async () => {
    const s = await stubs();
    s.openP3Alerts.mockResolvedValue([p3]);
    const posted: unknown[] = [];

    const result = await createOperatorAlertHandler(
      deps({ fetchImpl: telegramServer('ok', posted) }),
      fallback,
    )(message({ job: 'alert-digest' }));

    expect(result).toEqual({ ok: true });
    expect(posted).toHaveLength(2);
    expect(String((posted[0] as { text: string }).text)).toContain('Saklama süpürmesi');
    expect(String((posted[0] as { text: string }).text)).toContain('4 kez');
  });

  /** The table should say what went out, for p3 as for anything else. */
  it('records the send against every alert in it', async () => {
    const s = await stubs();
    s.openP3Alerts.mockResolvedValue([p3]);

    await createOperatorAlertHandler(
      deps({ fetchImpl: telegramServer('ok', []) }),
      fallback,
    )(message({ job: 'alert-digest' }));

    expect(s.recordAlertNotified).toHaveBeenCalledWith({}, 'a-3', [
      'telegram:111',
      'telegram:222',
    ]);
  });

  /**
   * A daily message saying nothing happened is how a channel becomes wallpaper,
   * and proving we are alive belongs to the dead man's switch - which lives
   * outside the system and does not need us well enough to write it.
   */
  it('sends nothing on a quiet day', async () => {
    const posted: unknown[] = [];

    await createOperatorAlertHandler(
      deps({ fetchImpl: telegramServer('ok', posted) }),
      fallback,
    )(message({ job: 'alert-digest' }));

    expect(posted).toHaveLength(0);
  });

  it('does not push the open p1 alerts as a side effect', async () => {
    const s = await stubs();
    s.openP3Alerts.mockResolvedValue([p3]);

    await createOperatorAlertHandler(
      deps({ fetchImpl: telegramServer('ok', []) }),
      fallback,
    )(message({ job: 'alert-digest' }));

    expect(s.openAlerts).not.toHaveBeenCalled();
  });
});
