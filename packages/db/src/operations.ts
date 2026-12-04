import { sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { recentInterventions, type InterventionRow } from './ops-actions.js';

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

/**
 * The site as a whole, not only the robots.
 *
 * Counts, flags and times - never a firm's name, a client's address or a
 * user's e-mail. The panel is read over one shared operator token, and the
 * rule that keeps that safe is the one this interface keeps: nothing in it
 * would identify anybody if it leaked.
 */
export interface SystemView {
  database: {
    /** Server sessions by role right now. The session pooler allows fifteen. */
    sessions: { role: string; count: number }[];
    sessionLimit: number;
    sizeMb: number;
    migrations: number;
    lastMigration: string | null;
    lastMigrationAt: Date | null;
  };
  /** The audit's questions that can be answered in a query: each line is a finding. */
  security: string[];
  /** What the worker says about itself (worker_heartbeats.detail), newest report. */
  worker: { reportedAt: Date | null; detail: Record<string, unknown> };
  customers: {
    firms: number;
    trialing: number;
    trialsEndingIn48h: number;
    active: number;
    pastDue: number;
    lapsed: number;
    signups7d: number;
    users: number;
    clients: number;
  };
  drafts: { awaitingReview: number; oldestAwaitingHours: number | null };
  deliveries: { pending: number; sent24h: number; failed24h: number; stuck: number; unsent: number };
  kvkk: { open: number; overdue: number; nextDueAt: Date | null };
  /** Jobs that died of exhaustion in the last week: what `dead-letter-retry` takes. */
  deadLetters: { queue: string; msgId: number; archivedAt: Date; readCount: number }[];
  interventions: InterventionRow[];
}

export interface OpenAlert {
  /** Stable across repeats; the handle `ops:act alert-resolve` takes. */
  dedupeKey: string;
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
  system: SystemView;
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

/** The dead-letter queues: the ones a worker drains. The rest were never used. */
const DRAINED_QUEUES = ['crawl', 'deliver', 'fanout', 'notify', 'retention', 'summarise'] as const;

/**
 * Supabase's session pooler, measured: past fifteen clients the next connection
 * is refused with EMAXCONNSESSION (vitest.config.ts has the story).
 */
const SESSION_LIMIT = 15;

async function systemView(db: Database): Promise<SystemView> {
  const [database] = await db.execute<Record<string, unknown>>(sql`
    select
      (select coalesce(json_agg(json_build_object('role', usename, 'count', n) order by n desc), '[]'::json)
         from (select usename, count(*)::int as n from pg_stat_activity
                where datname = current_database() and usename is not null
                group by usename) s) as sessions,
      (pg_database_size(current_database()) / 1048576)::int as size_mb,
      (select count(*)::int from _migrations) as migrations,
      (select name from _migrations order by applied_at desc, name desc limit 1) as last_migration,
      (select max(applied_at) from _migrations) as last_migration_at
  `);

  // The same questions `npm run db:audit` asks, where one query can answer them.
  const security = await db.execute<{ finding: string }>(sql`
    select 'RLS kapalı tablo: ' || c.relname as finding
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity and c.relname <> '_migrations'
    union all
    select 'Herkesin çağırabildiği SECURITY DEFINER fonksiyon: ' || p.proname
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'app' and p.prosecdef and has_function_privilege('public', p.oid, 'EXECUTE')
    union all
    select 'RLS zorlanmayan kiracı tablosu: ' || c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attname = 'org_id' and a.attnum > 0 and not a.attisdropped
     where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity and not c.relforcerowsecurity
    union all
    select 'API rolüne açık olmaması gereken tablo: ' || table_name || ' (' || grantee || ')'
      from information_schema.role_table_grants
     where table_schema = 'public' and grantee in ('anon', 'authenticated')
  `);

  const [worker] = await db.execute<{ last_seen_at: string | null; detail: Record<string, unknown> | null }>(sql`
    select last_seen_at, detail from worker_heartbeats
     where detail <> '{}'::jsonb
     order by last_seen_at desc limit 1
  `);

  // Counts only. A firm is a number here, a client is a number, a user is a number.
  const [counts] = await db.execute<Record<string, unknown>>(sql`
    select
      (select count(*)::int from organizations where closed_at is null) as firms,
      -- Every subscription count joins the firm and skips the closed ones. A
      -- closed firm keeps its subscription row, so counting them here reports
      -- trials and lapses for firms that no longer exist (measured 2026-09-26,
      -- with six closed firms and no live ones).
      (select count(*)::int from subscriptions s join organizations o on o.id = s.org_id
        where o.closed_at is null and s.status = 'trialing' and s.current_period_end > now()) as trialing,
      (select count(*)::int from subscriptions s join organizations o on o.id = s.org_id
        where o.closed_at is null and s.status = 'trialing'
          and s.current_period_end between now() and now() + interval '48 hours') as trials_ending,
      (select count(*)::int from subscriptions s join organizations o on o.id = s.org_id
        where o.closed_at is null and s.status = 'active'
          and (s.current_period_end is null or s.current_period_end > now())) as active,
      (select count(*)::int from subscriptions s join organizations o on o.id = s.org_id
        where o.closed_at is null and s.status = 'past_due') as past_due,
      (select count(*)::int from subscriptions s join organizations o on o.id = s.org_id
        where o.closed_at is null and not app.subscription_is_live(s.org_id)) as lapsed,
      (select count(*)::int from organizations
        where created_at > now() - interval '7 days' and closed_at is null) as signups_7d,
      -- Closing an account erases the login name to kapatildi-<hex> and keeps
      -- the row, so the name is what tells a person from a record of one.
      (select count(*)::int from users where username not like 'kapatildi-%') as users,
      (select count(*)::int from recipients where deleted_at is null and opted_out_at is null) as clients,
      (select count(*)::int from drafts where status in ('pending_review', 'edited')) as awaiting,
      (select (extract(epoch from now() - min(created_at)) / 3600)::int from drafts
        where status in ('pending_review', 'edited')) as oldest_awaiting_hours,
      (select count(*)::int from deliveries where status = 'pending') as pending,
      (select count(*)::int from deliveries where status = 'sent' and sent_at > now() - interval '24 hours') as sent_24h,
      (select count(*)::int from deliveries
        where status in ('failed', 'bounced') and updated_at > now() - interval '24 hours') as failed_24h,
      (select count(*)::int from deliveries
        where status = 'sending' and claimed_at < now() - interval '30 minutes') as stuck,
      (select count(*)::int from app.unsent_deliveries()) as unsent,
      (select count(*)::int from dsr_requests where status in ('received', 'in_progress')) as dsr_open,
      (select count(*)::int from dsr_requests where status in ('received', 'in_progress') and due_at < now()) as dsr_overdue,
      (select min(due_at) from dsr_requests where status in ('received', 'in_progress')) as dsr_next
  `);

  // A job that died of exhaustion was read five times before it was archived.
  // One query per queue: pgmq keeps one archive table each.
  const deadLetters: SystemView['deadLetters'] = [];
  for (const queue of DRAINED_QUEUES) {
    const rows = await db.execute<{ msg_id: string; archived_at: string; read_ct: number }>(sql`
      select msg_id::text, archived_at, read_ct from ${sql.raw(`pgmq.a_${queue}`)}
       where read_ct >= 5 and archived_at > now() - interval '7 days'
       order by archived_at desc limit 10
    `);
    for (const r of rows) {
      deadLetters.push({ queue, msgId: Number(r.msg_id), archivedAt: new Date(String(r.archived_at)), readCount: Number(r.read_ct) });
    }
  }

  const c = counts ?? {};
  const d = database ?? {};
  return {
    database: {
      sessions: (d['sessions'] as { role: string; count: number }[] | null) ?? [],
      sessionLimit: SESSION_LIMIT,
      sizeMb: Number(d['size_mb'] ?? 0),
      migrations: Number(d['migrations'] ?? 0),
      lastMigration: d['last_migration'] === null || d['last_migration'] === undefined ? null : String(d['last_migration']),
      lastMigrationAt: asDate(d['last_migration_at']),
    },
    security: security.map((r) => r.finding),
    worker: { reportedAt: asDate(worker?.last_seen_at), detail: worker?.detail ?? {} },
    customers: {
      firms: Number(c['firms'] ?? 0),
      trialing: Number(c['trialing'] ?? 0),
      trialsEndingIn48h: Number(c['trials_ending'] ?? 0),
      active: Number(c['active'] ?? 0),
      pastDue: Number(c['past_due'] ?? 0),
      lapsed: Number(c['lapsed'] ?? 0),
      signups7d: Number(c['signups_7d'] ?? 0),
      users: Number(c['users'] ?? 0),
      clients: Number(c['clients'] ?? 0),
    },
    drafts: {
      awaitingReview: Number(c['awaiting'] ?? 0),
      oldestAwaitingHours: c['oldest_awaiting_hours'] === null || c['oldest_awaiting_hours'] === undefined ? null : Number(c['oldest_awaiting_hours']),
    },
    deliveries: {
      pending: Number(c['pending'] ?? 0),
      sent24h: Number(c['sent_24h'] ?? 0),
      failed24h: Number(c['failed_24h'] ?? 0),
      stuck: Number(c['stuck'] ?? 0),
      unsent: Number(c['unsent'] ?? 0),
    },
    kvkk: {
      open: Number(c['dsr_open'] ?? 0),
      overdue: Number(c['dsr_overdue'] ?? 0),
      nextDueAt: asDate(c['dsr_next']),
    },
    deadLetters: deadLetters.sort((a, b) => b.archivedAt.getTime() - a.archivedAt.getTime()).slice(0, 20),
    interventions: await recentInterventions(db, 15),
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
    select id::text, dedupe_key, severity::text as severity, message_tr, first_seen_at, occurrence_count,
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
  const system = await systemView(db);

  return {
    takenAt: new Date(),
    system,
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
      dedupeKey: String(r['dedupe_key']),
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
