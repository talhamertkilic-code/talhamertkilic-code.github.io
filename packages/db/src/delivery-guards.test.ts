import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The red lines, read back out of the SQL that is supposed to enforce them.
 *
 * These are not a substitute for exercising the triggers against a live
 * Postgres. They exist because the rules below are the ones whose absence is
 * invisible: a dropped trigger, a widened grant or a scope quietly added to a
 * whitelist all leave a system that works perfectly until the day it sends
 * something nobody approved. A test that reads the migration catches the diff
 * that removes them, which is the moment it is cheapest to catch.
 */

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

const migrationFiles = readdirSync(migrationsDir)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((name) => ({ name, body: readFileSync(join(migrationsDir, name), 'utf8') }));

const migration = migrationFiles.map((f) => f.body).join('\n');

/**
 * The body of a function as it stands after every migration has run.
 *
 * Migrations apply in filename order and a later CREATE OR REPLACE wins, so the
 * last definition is the live one. Reading the first would have this suite
 * assert against a version the database no longer has - which is how a guard
 * test comes to certify behaviour that was replaced two migrations ago. It
 * happened while writing these: the rate-limit assertion failed against the
 * original lease function from 0006.
 */
function liveDefinitionOf(qualifiedName: string): string {
  const escaped = qualifiedName.replace(/\./g, '\\.');
  // Anchored on CREATE, because `COMMENT ON FUNCTION app.due_sources(...)` also
  // starts with "FUNCTION app.due_sources(" and would swallow everything up to
  // the next function's terminator.
  // `CREATE OR REPLACE` and a plain `CREATE` after a DROP are both how a
  // definition gets replaced - the second is the only way when the signature
  // changes. Matching only the first made every re-created function invisible
  // to these tests, which is the opposite of the point.
  // Any dollar-quote tag, not just `$$`. A body captured from
  // `pg_get_functiondef` comes back quoted as `$function$`, and a matcher that
  // only knew `$$` skipped it - then took the *previous* definition as the live
  // one, which is the exact trap the comment above warns about. On 2026-09-19 it
  // certified a function that had been dropped in the same migration.
  const all = [
    ...migration.matchAll(
      new RegExp(
        `CREATE (?:OR REPLACE )?FUNCTION ${escaped}\\([\\s\\S]*?AS \\$(\\w*)\\$[\\s\\S]*?\\$\\1\\$`,
        'g',
      ),
    ),
  ];
  const last = all.at(-1)?.[0];
  if (!last) throw new Error(`no definition of ${qualifiedName} found in the migrations`);
  return last;
}

describe('red line #2: no email without a lawyer approving it', () => {
  it('checks approval on the way into delivery_items, before the row exists', () => {
    expect(migration).toMatch(
      /CREATE TRIGGER\s+delivery_items_require_approval\s+BEFORE INSERT ON delivery_items/i,
    );
  });

  it('rejects a draft that is not approved, or approved by nobody', () => {
    const fn = liveDefinitionOf('app.assert_delivery_is_permitted');
    expect(fn).toContain("v_draft.status NOT IN ('approved', 'queued', 'sent')");
    expect(fn).toContain('v_draft.approved_by_user_id IS NULL');
    expect(fn).toContain('v_draft.approved_at IS NULL');
  });

  it('refuses a delivery item whose draft or recipient belongs to another firm', () => {
    const fn = liveDefinitionOf('app.assert_delivery_is_permitted');
    expect(fn).toContain('v_draft.org_id <> NEW.org_id');
    expect(fn).toContain('v_recipient_org IS DISTINCT FROM NEW.org_id');
  });

  /**
   * This assertion used to stop at the column, and that is how the hole lasted:
   * a pinned value nobody compares is, in migration text, indistinguishable from
   * an enforced one. The column existed, the constraint looked right, the test
   * passed, and nothing read the digest. Found by trying the insert against a
   * real database (red-lines.live.test.ts).
   */
  it('pins the approved recipient list, so approval covers who as well as what', () => {
    expect(migration).toMatch(/ADD COLUMN approved_recipient_digest text/i);
    expect(migration).toMatch(/drafts_recipient_digest_is_sha256/i);

    // And the gate actually reads it.
    const fn = liveDefinitionOf('app.assert_delivery_is_permitted');
    expect(fn).toContain('draft_recipients');
    expect(fn).toContain('approved_recipient_digest');
  });
});

describe('the package gate lives in the database', () => {
  it('resolves entitlements in SQL, as the single authority', () => {
    expect(migration).toMatch(/FUNCTION app\.org_has_entitlement\(p_org_id uuid, p_key text\)/i);
  });

  /**
   * The rule moved rather than went: since 20260917100000 every ceiling asks
   * `app.subscription_is_live`, so that is where the statuses are listed - and
   * where each one's clock is checked, which is what was missing.
   */
  it('grants on a lapsed card but not on a cancelled subscription', () => {
    const fn = liveDefinitionOf('app.subscription_is_live');
    expect(fn).toContain("status = 'trialing'");
    expect(fn).toContain("status = 'active'");
    expect(fn).toContain("status = 'past_due'");
    expect(fn).not.toContain("'cancelled'");
    expect(liveDefinitionOf('app.org_has_entitlement')).toContain('app.subscription_is_live');
  });

  it('checks the package before anything can be queued or sent', () => {
    for (const name of ['assert_delivery_is_permitted', 'assert_delivery_row_is_permitted']) {
      const body = liveDefinitionOf(`app.${name}`);
      expect(body).toContain("app.org_has_entitlement(NEW.org_id, 'client_delivery.enabled')");
    }
  });

  it('stops a Solo firm from keeping a client list at all', () => {
    const policy = migration.match(
      /CREATE POLICY recipients_require_delivery_package[\s\S]*?;/,
    )?.[0];
    expect(policy).toBeTruthy();
    expect(policy, 'must AND with tenant isolation rather than widen it').toContain('AS RESTRICTIVE');
    expect(policy).toContain(
      "app.org_has_entitlement(app.current_org_id(), 'client_delivery.enabled')",
    );
    // Scoped to the application role so the retention job, which runs as the
    // owner, can still delete a frozen firm's list - the one cleanup that would
    // otherwise be blocked by the very condition that makes it necessary.
    expect(policy).toContain('TO mr_app');
  });

  it('has no entitlement that could be bought to skip approval', () => {
    expect(migration).toMatch(/DELETE FROM plan_entitlements WHERE key = 'auto_send\.enabled'/i);
  });
});

describe('red line #7: the mailbox cannot be read', () => {
  /**
   * This used to read the `email_accounts_scopes_are_send_only` constraint and
   * check that its whitelist held `gmail.send` and nothing worse. That constraint
   * was dropped on 2026-09-25 when the mailbox became an SMTP connection - but the
   * test kept passing, because it searches every migration concatenated together
   * and the text of an applied migration never changes. A guard asserting a
   * constraint the database no longer has is not a guard; it is a green light
   * wired to nothing, which is the failure this whole file exists to prevent.
   *
   * The rule did not weaken, it changed shape: red line #7 is now structural.
   * SMTP has no read command, so the credential cannot open an inbox however it is
   * misused - there is no scope to widen. What can still go wrong is somebody
   * adding an OAuth adaptor back, so that is what is asserted.
   */
  const SMTP_MOVE = '20260925102000';
  const afterTheMove = migrationFiles.filter((f) => f.name >= SMTP_MOVE);

  it('really did move the mailbox to SMTP', () => {
    const move = migrationFiles.find((f) => f.name.startsWith(SMTP_MOVE));
    expect(move, 'the migration that replaced the OAuth grant').toBeTruthy();
    expect(move?.body).toMatch(/DROP COLUMN\s+scopes_granted/i);
    expect(move?.body).toMatch(/smtp_password_ciphertext/i);
  });

  it('never re-admits an OAuth scope', () => {
    const scopes = [
      'gmail.send',
      'gmail.readonly',
      'gmail.modify',
      'gmail.compose',
      'https://mail.google.com/',
      'Mail.Send',
    ];
    for (const file of afterTheMove) {
      for (const scope of scopes) {
        // Comments explaining the history are allowed to name them; SQL is not.
        const sqlOnly = file.body
          .split('\n')
          .filter((line) => !line.trim().startsWith('--'))
          .join('\n');
        expect(sqlOnly, `${file.name} names ${scope}`).not.toContain(scope);
      }
    }
  });

  it('keeps the sealed password out of the application role', () => {
    // The grant is column-level: mr_app may read the host and the username, and
    // cannot read the secret beside them however a route is later written.
    // The grant spans two lines in the migration, so whitespace is part of it.
    const grantOf = (column: string): RegExp =>
      new RegExp(`GRANT SELECT \\([^)]*${column}[^)]*\\)\\s*ON email_accounts TO mr_app`, 'i');

    expect(migration).toMatch(grantOf('smtp_host'));
    expect(migration).not.toMatch(grantOf('smtp_password_ciphertext'));
  });
});

describe('deliveries are evidence, not application state', () => {
  it('lets the application read them and nothing else', () => {
    expect(migration).toMatch(/GRANT SELECT ON deliveries TO mr_app;/);
    expect(migration).not.toMatch(
      /GRANT[^;]*(INSERT|UPDATE|DELETE)[^;]*ON deliveries[^;]*TO mr_app/i,
    );
  });

  it('never lets the application delete a queued item, only cancel it', () => {
    const grant = migration.match(/GRANT[^;]*ON delivery_items TO mr_app;/i)?.[0] ?? '';
    expect(grant).toMatch(/SELECT/);
    expect(grant).not.toMatch(/DELETE/);
  });

  it('cannot send the same client the same digest twice', () => {
    expect(migration).toMatch(/CREATE UNIQUE INDEX deliveries_one_digest_per_recipient_per_day/i);
  });
});

describe('the scheduler carries no business logic', () => {
  /**
   * Both ways a job body reaches the database.
   *
   * `cron.schedule` creates it and `cron.alter_job` replaces it, and a suite that
   * read only the first would go on certifying a body the scheduler no longer
   * runs - precisely the quietly-wrong guard this file exists to prevent. It
   * nearly happened here: the enqueue-once change rewrote six job bodies through
   * alter_job, and these assertions carried on passing against the original text.
   */
  /**
   * Migrations apply in filename order and the later word wins, so a job
   * re-scheduled under a name it already had replaces the body it had before.
   * Collecting every `cron.schedule` ever written would keep asserting against
   * a body the scheduler stopped running - the same trap `liveDefinitionOf`
   * exists for, one layer up.
   *
   * It caught a real one: the trial-expiry job was first written as an inline
   * UPDATE and replaced a migration later with an enqueue. Both are in the text;
   * only the second is in the database.
   */
  const scheduled = new Map<string, string>();
  for (const m of migration.matchAll(
    /cron\.(schedule|unschedule)\(\s*'([^']+)'(?:\s*,\s*'[^']+'\s*,\s*\$cron\$([\s\S]*?)\$cron\$)?/g,
  )) {
    const [, verb, name, body] = m;
    if (!name) continue;
    if (verb === 'unschedule') scheduled.delete(name);
    else scheduled.set(name, body ?? '');
  }

  /** The jobs that speak without the worker, because the worker may be the fault. */
  const OUT_OF_BAND = ['app.watchdog_run(', 'app.operations_digest(', 'app.record_operator_note('];

  const cronBodies = [
    ...scheduled.values(),
    // Replacements through alter_job carry no job name here; they are bodies the
    // scheduler runs either way and must satisfy the same rule.
    ...[...migration.matchAll(/cron\.alter_job\([\s\S]*?command\s*:=\s*\$cmd\$([\s\S]*?)\$cmd\$/g)].map(
      (m) => m[1] ?? '',
    ),
  ];

  it('schedules something', () => {
    expect(cronBodies.length).toBeGreaterThanOrEqual(4);
  });

  it('reads the replacements as well as the original schedules', () => {
    expect(cronBodies.some((b) => b.includes('app.enqueue_once('))).toBe(true);
  });

  /**
   * Every cron body may only enqueue. Logic inside a cron expression cannot be
   * unit tested, does not show up in a diff anyone reviews, and when it breaks it
   * breaks silently - which for a crawler means the product quietly stops
   * noticing that the law changed.
   */
  it.each(cronBodies)('only enqueues: %s', (body: string) => {
    // Two exceptions, and they are the reason the rule exists rather than a hole
    // in it. On 2026-09-18 the system had been dead for eight days and every
    // alarm about the outage was sitting in a queue behind the outage, because
    // the only way to say anything went through the worker. The watchman and the
    // morning report speak from inside the database instead, so they must not
    // enqueue - that is the whole point of them.
    //
    // Each body is still a single function call, so no logic lives in the cron
    // expression, which is the part this rule actually protects.
    if (OUT_OF_BAND.some((name) => body.includes(name))) {
      expect(body).not.toMatch(/app\.enqueue/);
      expect(body).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
      return;
    }
    expect(body).toMatch(/app\.enqueue(_once)?\(/);
    expect(body).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
  });

  it('never calls pgmq.send directly, so the personal-data guard cannot be skipped', () => {
    for (const body of cronBodies) expect(body).not.toContain('pgmq.send');
  });

  /**
   * The de-duplicating wrapper must go through app.enqueue, not around it.
   *
   * Red line #9 lives inside app.enqueue, in assert_no_personal_data. A wrapper
   * that called pgmq.send itself would be a second door into every queue in the
   * system, and the guard would be intact while being trivially bypassed.
   */
  it('enqueue_once delegates to enqueue rather than to pgmq directly', () => {
    const fn = liveDefinitionOf('app.enqueue_once');
    expect(fn).toContain('app.enqueue(');
    // The call, not the name: the function's own comment says why it must never
    // reach pgmq.send, and matching the bare name failed on that comment.
    expect(fn).not.toContain('pgmq.send(');
  });

  /**
   * The daily client digest is deliberately not de-duplicated. It fires only in
   * the firm's chosen hour, so it cannot pile up - and suppressing today's
   * because yesterday's was still queued would drop a day of client mail rather
   * than delay it.
   */
  it('leaves the daily digest job able to enqueue every day', () => {
    const digest = cronBodies.filter((b) => b.includes('bundleForOrgId'));
    expect(digest.length).toBeGreaterThan(0);
    for (const body of digest) expect(body).not.toContain('app.enqueue_once(');
  });
});

describe('the crawl cadence', () => {
  it('skips suspended sources, which is the kill switch we promise institutions', () => {
    expect(liveDefinitionOf('app.due_sources')).toContain("s.status = 'active'");
  });

  it('never queues work for a domain whose circuit is open', () => {
    const fn = liveDefinitionOf('app.due_sources');
    const openCircuitChecks = fn.match(/circuit_open_until IS NULL OR circuit_open_until < p_now/g);
    // Once for each tier: an open circuit must stop the probe as well as the poll.
    expect(openCircuitChecks).toHaveLength(2);
  });

  it('keeps the off-window probe out of the quiet hours', () => {
    expect(liveDefinitionOf('app.due_sources')).toContain('local_hour >= 6');
  });

  /**
   * The scheduler must not queue work the politeness lease will refuse.
   *
   * The budget was checked for the off-window probe and not for the in-window
   * poll, so a spent budget meant cron enqueued a job every five minutes that
   * could only fail. Measured before the fix: 21 requests against a budget of
   * 10, a queue depth of 27, and four politeness refusals in one worker pass.
   */
  it('respects the daily budget in both tiers, not just the probe', () => {
    const fn = liveDefinitionOf('app.due_sources');
    const budgetChecks = fn.match(/requests_today < domain_budget/g);
    expect(budgetChecks, 'both tiers must check the domain budget').toHaveLength(2);
  });

  it('measures the budget against the domain rather than the source', () => {
    expect(liveDefinitionOf('app.due_sources')).toContain('app.domain_daily_budget(c.domain)');
  });

  it('never lets the probe eat the budget the real window needs', () => {
    expect(liveDefinitionOf('app.due_sources')).toContain(
      'requests_today < floor(domain_budget * off_window_budget_share)',
    );
    expect(migration).toMatch(/off_window_budget_share\s+BETWEEN 0 AND 0\.5/);
  });

  it('keeps the off-window probe at least an hour apart, so it stays a probe', () => {
    expect(migration).toMatch(/poll_interval_off_window_s BETWEEN 3600 AND 86400/);
  });

  it('remembers a rate limit for the rest of the day rather than one request', () => {
    expect(liveDefinitionOf('app.release_domain_lease')).toContain(
      'WHEN p_rate_limited THEN least(8.0, delay_multiplier * 2)',
    );
  });

  it('replaces the old lease function instead of leaving an ambiguous overload', () => {
    // Adding a defaulted argument creates a second overload rather than
    // replacing the first, and every existing three-argument call would then
    // fail as ambiguous - at runtime, in the crawler, not here.
    const dropAt = migration.indexOf('DROP FUNCTION IF EXISTS app.release_domain_lease');
    const createAt = migration.indexOf('p_rate_limited    boolean DEFAULT false');
    expect(dropAt).toBeGreaterThan(-1);
    expect(dropAt).toBeLessThan(createAt);
  });

  it('budgets by domain rather than by source', () => {
    expect(migration).toMatch(/FUNCTION app\.domain_daily_budget\(p_domain text\)/i);
    expect(migration).toContain('SELECT COALESCE(MIN(daily_request_budget), 10)');
  });
});

/**
 * The trial ends, and it ends on the package the firm chose.
 *
 * Both halves of one thing. The trial used always to open on Solo whatever the
 * price table had sold, and nothing ever ended it: no route read the
 * subscription and `org_has_entitlement` only closed client delivery, so the
 * whole product stayed free after the five days. These read the SQL back,
 * because the way both would return is a later migration replacing a function
 * with one that forgets to ask.
 */
describe('the trial', () => {
  it('starts on the package the firm chose, and never on Partner', () => {
    const fn = liveDefinitionOf('app.sign_up');
    // Chosen, not hard-coded: the old body ended `WHERE p.key = 'solo'`.
    expect(fn).toContain("WHERE p.key = v_want");
    expect(fn).toMatch(/v_want NOT IN \('solo', 'buro'\)/);
  });

  it('is over when its last day is, whatever the stored status says', () => {
    const fn = liveDefinitionOf('app.subscription_is_live');
    expect(fn).toMatch(/status = 'trialing'[\s\S]*current_period_end > now\(\)/);
  });

  it('gives a failed card a bounded grace rather than an open one', () => {
    const fn = liveDefinitionOf('app.subscription_is_live');
    expect(fn).toMatch(/status = 'past_due'[\s\S]*interval '14 days'/);
  });

  it('is the one question every ceiling and permission asks', () => {
    for (const name of ['app.org_has_entitlement', 'app.org_entitlement_limit', 'app.seat_limit']) {
      expect(liveDefinitionOf(name), name).toContain('app.subscription_is_live');
    }
  });

  it('cannot be restarted by switching packages', () => {
    const fn = liveDefinitionOf('app.choose_trial_plan');
    // The end date is read into v_ends and never assigned.
    expect(fn).toContain("SET plan_id = v_plan, updated_at = now()");
    expect(fn).not.toMatch(/SET[\s\S]*current_period_end\s*=/);
    expect(fn).toMatch(/status = 'trialing'/);
    expect(fn).toMatch(/m\.role = 'owner'/);
  });
});

/**
 * The watchman, read back out of the SQL.
 *
 * On 2026-09-18 the system had been dead for eight days and nobody knew. The
 * alarms were written, tested and correct; what raises them is a cron job that
 * enqueues work for the worker, and the worker was the dead thing. Every alarm
 * about the outage sat in a queue behind the outage.
 *
 * So the one rule that matters here is negative: the watchman must not touch
 * the worker, the queue, or anything the application runs. These assert that.
 */
/**
 * The night, read back out of the SQL.
 *
 * "Gece 00:00-06:00 arası hiç istek yapmayız" is printed on the page every
 * request points institutions to. It was enforced only where crawls are
 * scheduled; 45 requests in ten days were made in those hours anyway (measured
 * 2026-09-19). The lease is what every request has to hold, so the rule is there.
 */
describe('the quiet hours', () => {
  it('are defined once, in Istanbul time', () => {
    const fn = liveDefinitionOf('app.is_quiet_hour');
    expect(fn).toContain("AT TIME ZONE 'Europe/Istanbul'");
    expect(fn).toContain('< 6');
  });

  it('are refused by the lease before anything is claimed', () => {
    const fn = liveDefinitionOf('app.acquire_domain_lease');
    const guard = fn.indexOf('IF app.is_quiet_hour(now()) THEN');
    expect(guard).toBeGreaterThan(-1);
    // Before the row is touched, the budget spent or a probe consumed.
    expect(guard).toBeLessThan(fn.indexOf('INSERT INTO public.domain_leases'));
    expect(guard).toBeLessThan(fn.indexOf('requests_today'));
  });
});

describe('the watchman', () => {
  it('asks the three questions an outage can answer to', () => {
    const fn = liveDefinitionOf('app.watchdog_findings');
    // The process is gone, the process is stuck, or both look fine and nothing
    // moves. Only the first was ever noticed by anything.
    expect(fn).toContain('worker_heartbeats');
    expect(fn).toContain('enqueued_at');
    expect(fn).toContain('fetch_attempts');
  });

  it('does not call a pause we chose an outage, and believes only live workers about it', () => {
    const fn = liveDefinitionOf('app.watchdog_findings');
    const nothingFetched = fn.slice(fn.indexOf('-- 3.'), fn.indexOf('-- 4.'));
    // While PAID_WORK_PAUSED is set nothing is fetched on purpose; this finding
    // woke the operators every night for a decision they had made themselves.
    expect(nothingFetched).toContain(`'{"paidWorkPaused": true}'`);
    // Every live worker has to say it: bool_and, not bool_or, so a restart with
    // the pause lifted is not outvoted by the process it replaces.
    expect(nothingFetched).toContain('bool_and(');
    // A pause reported by a worker that has since gone silent says nothing
    // about now - and no live worker at all means no known pause.
    expect(nothingFetched).toMatch(/last_seen_at > now\(\) - interval '20 minutes'/);
    expect(nothingFetched).toMatch(/NOT coalesce\([\s\S]*\), false\)/);
  });

  it('records from inside the database, not through the queue', () => {
    const fn = liveDefinitionOf('app.watchdog_run');
    // The note lands in an outbox that the worker does not own. Two long-lived
    // processes carry it, and the API is one of them, so the alarm about a dead
    // worker does not need the worker.
    expect(fn).toContain('app.record_operator_note');
    // The failure being fixed. Either of these would put the alarm about the
    // outage behind the outage again.
    expect(fn).not.toContain('app.enqueue');
    expect(fn).not.toContain('pgmq.send');
    // And it makes no network call of its own. pg_net could do that, but
    // installing it grants PUBLIC - therefore mr_app - the right to post
    // anywhere and to read the bot token out of the request queue, and none of
    // those grants can be revoked by this project's role (measured 2026-09-19).
    expect(fn).not.toContain('net.http_post');
  });

  it('carries no credential of its own', () => {
    const fn = liveDefinitionOf('app.watchdog_run');
    // The bot token lived in app_settings only so that SQL could send. Nothing
    // in SQL sends any more, so the database stops holding the credential.
    expect(fn).not.toContain('watchdog_telegram_bot_token');
    expect(fn).not.toContain('app_settings');
  });

  it('holds its tongue between shouts', () => {
    const fn = liveDefinitionOf('app.watchdog_run');
    // An outage lasting a week should produce a message every few hours. One
    // every ten minutes is indistinguishable from noise and gets muted, which
    // is how the next outage goes unnoticed for eight days.
    expect(fn).toContain('p_cooldown_minutes');
    expect(fn).toMatch(/RETURN 'cooldown'/);
  });

  it('keeps the log even when it has no phone', () => {
    // Recording and sending are now separate steps in separate processes, which
    // is what makes this true by construction rather than by ordering: the
    // watchman's only job is the note. An unconfigured Telegram leaves it in
    // the outbox, where `ops:status` and the operations page still read it.
    const record = liveDefinitionOf('app.record_operator_note');
    expect(record).toContain('INSERT INTO public.watchdog_notices');
    expect(record).not.toContain('TELEGRAM');
    expect(record).not.toContain('app_settings');
  });

  it('hands a note to one courier only', () => {
    const claim = liveDefinitionOf('app.claim_operator_notes');
    // Both the API and the worker run this loop. Without SKIP LOCKED the same
    // outage would arrive on every phone twice, which is how a channel gets
    // muted.
    expect(claim).toContain('FOR UPDATE SKIP LOCKED');
    // A courier killed between claiming and sending must not bury the alarm.
    expect(claim).toContain('p_stale_after');
    // And an undeliverable note must not be retried until the end of time.
    expect(claim).toContain('p_max_attempts');
  });

  it('runs on a schedule of its own', () => {
    expect(migration).toMatch(/cron\.schedule\(\s*\n?\s*'watchdog'/);
  });
});
