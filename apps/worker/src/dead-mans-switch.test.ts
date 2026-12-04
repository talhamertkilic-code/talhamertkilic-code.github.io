import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@mr/db';
import { startDeadMansSwitch } from './dead-mans-switch.js';
import type { ConsumerHandle } from './consumer.js';

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, freshestHeartbeatAt: vi.fn() };
});

async function heartbeatStub(): Promise<ReturnType<typeof vi.fn>> {
  return (
    (await import('@mr/db')) as unknown as { freshestHeartbeatAt: ReturnType<typeof vi.fn> }
  ).freshestHeartbeatAt;
}

const PING = 'https://hc.example/abc';

function pingServer(ok = true): { fetchImpl: typeof fetch; urls: string[] } {
  const urls: string[] = [];
  const fetchImpl = (async (url: string | URL | Request) => {
    urls.push(String(url));
    return new Response('OK', { status: ok ? 200 : 500 });
  }) as unknown as typeof fetch;
  return { fetchImpl, urls };
}

async function until(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for the switch');
    await new Promise((r) => setTimeout(r, 5));
  }
}

let handle: ConsumerHandle | null = null;
const logs: Record<string, unknown>[] = [];

function start(fetchImpl: typeof fetch): ConsumerHandle {
  handle = startDeadMansSwitch({
    db: {} as Database,
    pingUrl: PING,
    workerId: 'test-worker',
    log: (event) => logs.push(event),
    fetchImpl,
    intervalMs: 10,
    stalenessMs: 300_000,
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

describe('the alarm that cannot come from inside', () => {
  it('checks in when the consumers are looping', async () => {
    const heartbeat = await heartbeatStub();
    heartbeat.mockResolvedValue(new Date(Date.now() - 30_000));
    const { fetchImpl, urls } = pingServer();

    start(fetchImpl);
    await until(() => urls.length > 0);

    expect(urls[0]).toBe(PING);
    expect(heartbeat).toHaveBeenCalledWith({}, 'test-worker');
  });

  /**
   * The whole point of reading the database rather than a local flag. A switch
   * that fired on "the process is alive" would keep reassuring the monitor while
   * the worker sat unable to read a single job - the most likely real failure,
   * and the worst one to be quiet about.
   */
  it('reports failure when the database cannot be reached', async () => {
    const heartbeat = await heartbeatStub();
    heartbeat.mockRejectedValue(new Error('ECONNREFUSED'));
    const { fetchImpl, urls } = pingServer();

    start(fetchImpl);
    await until(() => urls.length > 0);

    expect(urls[0]).toBe(`${PING}/fail`);
    await until(() => logs.some((l) => l.event === 'dead_mans_switch_reported_failure'));
  });

  /** A process that is up while its consumers have stopped is not healthy. */
  it('reports failure when the heartbeat has gone stale', async () => {
    const heartbeat = await heartbeatStub();
    heartbeat.mockResolvedValue(new Date(Date.now() - 3_600_000));
    const { fetchImpl, urls } = pingServer();

    start(fetchImpl);
    await until(() => urls.length > 0);

    expect(urls[0]).toBe(`${PING}/fail`);
  });

  it('reports failure when no consumer has ever checked in', async () => {
    const heartbeat = await heartbeatStub();
    heartbeat.mockResolvedValue(null);
    const { fetchImpl, urls } = pingServer();

    start(fetchImpl);
    await until(() => urls.length > 0);

    expect(urls[0]).toBe(`${PING}/fail`);
  });

  it('keeps checking in on a schedule', async () => {
    const heartbeat = await heartbeatStub();
    heartbeat.mockResolvedValue(new Date());
    const { fetchImpl, urls } = pingServer();

    start(fetchImpl);
    await until(() => urls.length >= 3);
  });

  /**
   * Nothing to escalate to: if we cannot reach the monitor, the monitor is about
   * to notice our silence, which is the outcome we wanted anyway.
   */
  it('survives an unreachable monitor', async () => {
    const heartbeat = await heartbeatStub();
    heartbeat.mockResolvedValue(new Date());
    const failing = (async () => {
      throw new Error('DNS');
    }) as unknown as typeof fetch;

    start(failing);
    await until(() => logs.some((l) => l.event === 'dead_mans_switch_unreachable'));
  });

  it('notices a monitor that refuses the ping', async () => {
    const heartbeat = await heartbeatStub();
    heartbeat.mockResolvedValue(new Date());
    const { fetchImpl } = pingServer(false);

    start(fetchImpl);
    await until(() => logs.some((l) => l.event === 'dead_mans_switch_rejected'));
  });

  /** Shutdown must not wait out the interval. */
  it('stops promptly', async () => {
    const heartbeat = await heartbeatStub();
    heartbeat.mockResolvedValue(new Date());
    const h = startDeadMansSwitch({
      db: {} as Database,
      pingUrl: PING,
      workerId: 'test-worker',
      log: () => {},
      fetchImpl: pingServer().fetchImpl,
      intervalMs: 600_000,
    });

    await until(() => true);
    h.stop();
    const finished = await Promise.race([
      h.done.then(() => true),
      new Promise<boolean>((r) => setTimeout(() => r(false), 1000)),
    ]);

    expect(finished).toBe(true);
  });
});
