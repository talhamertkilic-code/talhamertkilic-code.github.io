import { freshestHeartbeatAt, type Database } from '@mr/db';
import type { ConsumerHandle } from './consumer.js';

/**
 * The one alarm that cannot come from inside.
 *
 * Every other alert in this system is raised by code running in it, which means
 * none of them can report the system's own death. `.env.example` has described
 * this switch since the beginning and no code ever read HEALTHCHECK_PING_URL, so
 * the whole worker could stop and the only signal would have been an absence
 * nobody was watching for.
 *
 * What is pinged matters more than that it pings. A switch that fired on "the
 * process is alive" would keep reassuring an external monitor while the worker
 * sat unable to reach the database - the most likely real failure, and the one
 * it would be worst to be quiet about. So the ping is earned: the database is
 * queried, and the answer has to say a consumer has looped recently. The query
 * is both halves of the check at once, since it cannot succeed if the database
 * is unreachable.
 *
 * When the check fails we say so rather than falling silent. Silence works - the
 * monitor eventually notices - but its grace period is minutes we do not need to
 * spend when we already know the answer.
 */

export interface DeadMansSwitchOptions {
  db: Database;
  /** healthchecks.io or equivalent. `${url}/fail` signals a known-bad state. */
  pingUrl: string;
  /** The prefix each consumer's heartbeat row carries. */
  workerId: string;
  log: (event: Record<string, unknown>) => void;
  fetchImpl?: typeof fetch | undefined;
  /** How often to check in. Must be well under the monitor's grace period. */
  intervalMs?: number;
  /** Older than this and the consumers are not looping, whatever the process is doing. */
  stalenessMs?: number;
}

export function startDeadMansSwitch(options: DeadMansSwitchOptions): ConsumerHandle {
  const { db, pingUrl, workerId, log } = options;
  const doFetch = options.fetchImpl ?? fetch;
  const intervalMs = options.intervalMs ?? 60_000;
  const stalenessMs = options.stalenessMs ?? 300_000;

  let running = true;
  let wake: (() => void) | null = null;

  const done = (async () => {
    while (running) {
      await checkIn();
      // Re-tested after the check-in, not only before it. A stop arriving while
      // the database round trip is in flight leaves `wake` unset, so without
      // this the loop would go on to sleep out the whole interval and hold
      // shutdown open for it - a minute of hanging on every restart.
      if (!running) break;
      await interruptibleSleep(intervalMs);
    }
  })();

  async function checkIn(): Promise<void> {
    let healthy: boolean;
    let detail: Record<string, unknown>;

    try {
      const seenAt = await freshestHeartbeatAt(db, workerId);
      const ageMs = seenAt === null ? null : Date.now() - seenAt.getTime();
      healthy = ageMs !== null && ageMs <= stalenessMs;
      detail = { heartbeatAgeMs: ageMs };
    } catch (error) {
      // Reaching the database is the work. Failing to is exactly the state this
      // switch exists to report, not an error to retry quietly.
      healthy = false;
      detail = { error: String(error) };
    }

    try {
      const response = await doFetch(healthy ? pingUrl : `${pingUrl}/fail`, { method: 'POST' });
      if (!response.ok) {
        log({ level: 'warn', event: 'dead_mans_switch_rejected', status: response.status });
        return;
      }
    } catch (error) {
      // Nothing to escalate to. If we cannot reach the monitor, the monitor is
      // about to notice our silence, which is the outcome we wanted anyway.
      log({ level: 'warn', event: 'dead_mans_switch_unreachable', error: String(error) });
      return;
    }

    if (!healthy) log({ level: 'error', event: 'dead_mans_switch_reported_failure', ...detail });
  }

  /** Sleeps, but returns at once when stopped, so shutdown is not a minute long. */
  function interruptibleSleep(ms: number): Promise<void> {
    if (!running) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(finish, ms);
      wake = finish;
      function finish(): void {
        clearTimeout(timer);
        wake = null;
        resolve();
      }
    });
  }

  return {
    stop: () => {
      running = false;
      wake?.();
    },
    done,
  };
}
