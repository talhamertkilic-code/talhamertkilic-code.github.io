import { sql } from 'drizzle-orm';
import type { Database } from './client.js';

/**
 * What the robots have been doing, in one query each.
 *
 * `ops:status` has answered this from the start and answers it well - but only
 * to somebody at a terminal, and "when did the crawler last run" is a question
 * that gets asked from a phone on a Sunday. So the same facts are gathered here
 * once and worn two ways: a Telegram reply and an operations page.
 *
 * Nothing in this file touches tenant data. Source names, timestamps and counts
 * - no firm, no client, no address - which is what makes it safe to put behind
 * one shared operator token rather than a session.
 */

export interface SourceActivity {
  key: string;
  nameTr: string;
  status: string;
  /** When we last made a request to it, successful or not. */
  lastAttemptAt: Date | null;
  /** When it last gave us something we kept. */
  lastDocumentAt: Date | null;
  /** Requests in the last 24 hours, and how many of those failed. */
  attempts24h: number;
  failures24h: number;
  documents7d: number;
  /** Set when the domain's circuit breaker is open. */
  frozenUntil: Date | null;
}

export interface QueueDepth {
  queue: string;
  waiting: number;
  oldestMinutes: number | null;
}

export interface WorkerPresence {
  role: string;
  lastSeenAt: Date;
  minutesAgo: number;
}

export interface OpenAlert {
  id: string;
  severity: string;
  messageTr: string;
  firstSeenAt: Date;
  occurrenceCount: number;
  acknowledged: boolean;
  notified: boolean;
}

export interface OperationsSnapshot {
  takenAt: Date;
  /** The watchman's own findings: empty means the system is working. */
  findings: string[];
  sources: SourceActivity[];
  queues: QueueDepth[];
  workers: WorkerPresence[];
  alerts: OpenAlert[];
  totals: {
    attempts24h: number;
    failures24h: number;
    documents24h: number;
    summaries24h: number;
    lastAttemptAt: Date | null;
    lastDocumentAt: Date | null;
    /**
     * What the summariser spent, in dollars.
     *
     * Operator-only, and that is a rule rather than a habit: `operationsSnapshot`
     * is reached through one shared operator token and never through a firm's
     * session, and no tenant-facing query in this package selects `cost_usd`.
     * `operations-privacy.test.ts` holds that line - what we pay to run this is
     * nobody's business but ours, and a number that leaks onto a customer's
     * screen cannot be unshown.
     */
    costUsd24h: number;
    costUsd30d: number;
  };
}

function asDate(value: unknown): Date | null {
  return value === null || value === undefined ? null : new Date(String(value));
}

export async function operationsSnapshot(db: Database): Promise<OperationsSnapshot> {
  const findings = await db.execute<{ finding: string }>(sql`
    select finding from app.watchdog_findings()
  `);

  /**
   * One row per source, and deliberately a left join from `sources`: a source
   * that has never been fetched has to appear with nulls rather than vanish.
   * The one we most need to see is the one with no rows at all.
   */
  const sources = await db.execute<Record<string, unknown>>(sql`
    select
      s.key,
      s.name_tr,
      s.status::text as status,
      (select max(f.attempted_at) from fetch_attempts f where f.source_id = s.id) as last_attempt_at,
      (select max(coalesce(d.published_at, d.observed_at)) from documents d where d.source_id = s.id)
        as last_document_at,
      (select count(*)::int from fetch_attempts f
        where f.source_id = s.id and f.attempted_at > now() - interval '24 hours') as attempts_24h,
      -- One answer to "was that a failure", shared with the morning report.
      -- A 404 on /robots.txt is not one: it means the site has no robots file,
      -- which is normal and already recorded as absent. Counting those had six
      -- healthy sources reported as broken (20260918155000).
      (select count(*)::int from fetch_attempts f
        where f.source_id = s.id and f.attempted_at > now() - interval '24 hours'
          and app.attempt_is_failure(f.url, f.http_status, f.failure_kind::text))
        as failures_24h,
      (select count(*)::int from documents d
        where d.source_id = s.id and d.created_at > now() - interval '7 days') as documents_7d,
      -- The circuit breaker's own column, which is what "frozen" means here:
      -- five consecutive failures freeze the domain for 24 hours.
      (select l.circuit_open_until from domain_leases l
        where l.domain = s.domain and l.circuit_open_until > now()) as frozen_until
    from sources s
    order by s.status, s.key
  `);

  const queues = await db.execute<{ queue_name: string; queue_length: string; oldest: number | null }>(sql`
    select queue_name, queue_length, oldest_msg_age_sec as oldest from pgmq.metrics_all()
  `);

  const workers = await db.execute<{ role: string; last_seen_at: string; minutes: number }>(sql`
    select role, max(last_seen_at) as last_seen_at,
           (extract(epoch from now() - max(last_seen_at)) / 60)::int as minutes
      from worker_heartbeats group by role order by role
  `);

  const alerts = await db.execute<Record<string, unknown>>(sql`
    select id::text, severity::text as severity, message_tr, first_seen_at, occurrence_count,
           acknowledged_at is not null as acknowledged,
           coalesce(notification_count, 0) > 0 as notified
      from operator_alerts
     where status = 'open'
     order by severity, first_seen_at desc
     limit 20
  `);

  const totals = await db.execute<Record<string, unknown>>(sql`
    select
      (select count(*)::int from fetch_attempts where attempted_at > now() - interval '24 hours') as attempts_24h,
      (select count(*)::int from fetch_attempts
        where attempted_at > now() - interval '24 hours'
          and app.attempt_is_failure(url, http_status, failure_kind::text)) as failures_24h,
      (select count(*)::int from documents where created_at > now() - interval '24 hours') as documents_24h,
      (select count(*)::int from summaries where created_at > now() - interval '24 hours') as summaries_24h,
      (select max(attempted_at) from fetch_attempts) as last_attempt_at,
      (select max(created_at) from documents) as last_document_at,
      (select coalesce(sum(cost_usd), 0) from crawl_runs
        where started_at > now() - interval '24 hours') as cost_24h,
      (select coalesce(sum(cost_usd), 0) from crawl_runs
        where started_at > now() - interval '30 days') as cost_30d
  `);

  const t = totals[0] ?? {};

  return {
    takenAt: new Date(),
    findings: findings.map((r) => r.finding),
    sources: sources.map((r) => ({
      key: String(r['key']),
      nameTr: String(r['name_tr']),
      status: String(r['status']),
      lastAttemptAt: asDate(r['last_attempt_at']),
      lastDocumentAt: asDate(r['last_document_at']),
      attempts24h: Number(r['attempts_24h'] ?? 0),
      failures24h: Number(r['failures_24h'] ?? 0),
      documents7d: Number(r['documents_7d'] ?? 0),
      frozenUntil: asDate(r['frozen_until']),
    })),
    queues: queues
      .map((r) => ({
        queue: String(r.queue_name),
        waiting: Number(r.queue_length ?? 0),
        oldestMinutes: r.oldest === null ? null : Math.round(Number(r.oldest) / 60),
      }))
      .filter((q) => q.waiting > 0),
    workers: workers.map((r) => ({
      role: String(r.role),
      lastSeenAt: new Date(String(r.last_seen_at)),
      minutesAgo: Number(r.minutes ?? 0),
    })),
    alerts: alerts.map((r) => ({
      id: String(r['id']),
      severity: String(r['severity']),
      messageTr: String(r['message_tr']),
      firstSeenAt: new Date(String(r['first_seen_at'])),
      occurrenceCount: Number(r['occurrence_count'] ?? 1),
      acknowledged: r['acknowledged'] === true,
      notified: r['notified'] === true,
    })),
    totals: {
      attempts24h: Number(t['attempts_24h'] ?? 0),
      failures24h: Number(t['failures_24h'] ?? 0),
      documents24h: Number(t['documents_24h'] ?? 0),
      summaries24h: Number(t['summaries_24h'] ?? 0),
      lastAttemptAt: asDate(t['last_attempt_at']),
      lastDocumentAt: asDate(t['last_document_at']),
      costUsd24h: Number(t['cost_24h'] ?? 0),
      costUsd30d: Number(t['cost_30d'] ?? 0),
    },
  };
}

/**
 * Put a source at the front of the queue, by name.
 *
 * `app.enqueue` rather than `enqueue_once`, because a person asking twice means
 * they want it twice - the dedupe exists for a clock that repeats itself, not
 * for somebody watching a website that just came back up.
 *
 * Returns what to say: the source, or the near misses when the name was not
 * quite right. `resmi gazete` and `Resmî Gazete` both arrive here as
 * `resmi-gazete`; anything else gets a list rather than a shrug.
 */
export async function requestSourceCrawl(
  db: Database,
  sourceKey: string,
): Promise<
  | { ok: true; key: string; nameTr: string }
  | { ok: false; reason: 'unknown'; suggestions: string[] }
  | { ok: false; reason: 'inactive'; key: string; nameTr: string; status: string }
> {
  const rows = await db.execute<{ id: string; key: string; name_tr: string; status: string }>(sql`
    select id::text, key, name_tr, status::text as status from sources where key = ${sourceKey}
  `);

  const source = rows[0];
  if (!source) {
    const near = await db.execute<{ key: string }>(sql`
      select key from sources
       where key like ${`%${sourceKey}%`} or ${sourceKey} like '%' || key || '%'
       order by key limit 5
    `);
    return { ok: false, reason: 'unknown', suggestions: near.map((r) => r.key) };
  }

  if (source.status !== 'active') {
    return { ok: false, reason: 'inactive', key: source.key, nameTr: source.name_tr, status: source.status };
  }

  await db.execute(sql`
    select app.enqueue('crawl', jsonb_build_object('sourceId', ${source.id}::text, 'tier', 'in_window'))
  `);

  return { ok: true, key: source.key, nameTr: source.name_tr };
}
