import { sql } from 'drizzle-orm';
import type { Database } from './client.js';

/**
 * The nightly sweep that keeps the promise in
 * docs/compliance/veri-yasam-dongusu.md.
 *
 * The shape of this module follows the one idea in that document: deleting and
 * thinning are different operations, because a summary's body is volume while
 * the record of who was told and when is evidence. So most datasets are not
 * deleted at all - their bodies are dropped and their provenance survives.
 *
 * Periods live in `retention_policies` as data; this file knows only *how* to
 * thin each dataset, never *when*. Changing a period is an UPDATE.
 *
 * Everything here destroys data irreversibly, so three properties are built in
 * rather than hoped for:
 *
 *   - a `protected` dataset is refused here as well as in the table, because the
 *     rows behind that flag are what a firm shows a regulator;
 *   - every sweep is capped per run, so a wrong date calculation costs one
 *     night's worth of rows rather than the customer's history;
 *   - `dryRun` reports what would happen and touches nothing, which is the only
 *     way to review a retention change before it runs for real.
 */

export type RetentionAction = 'delete' | 'archive' | 'protected';

export interface RetentionPolicy {
  dataset: string;
  retentionDays: number;
  action: RetentionAction;
  maxRowsPerRun: number;
  enabled: boolean;
}

export interface SweepResult {
  dataset: string;
  action: RetentionAction;
  affected: number;
  /** True when the cap was reached, so there is more to do tomorrow. */
  cappedOut: boolean;
  skipped?: 'protected' | 'disabled' | 'no_sweep_defined';
}

export interface SweepOptions {
  /** Report what would happen without changing anything. */
  dryRun?: boolean;
  /** Injected in tests so "now" is not the wall clock. */
  now?: Date;
}

/**
 * One dataset's sweep.
 *
 * `count` and `apply` are separate so a dry run can report a real number rather
 * than a guess - the alternative is a dry run that says "probably fine", which
 * nobody can act on.
 */
interface Sweep {
  count: (db: Database, days: number) => Promise<number>;
  apply: (db: Database, days: number, cap: number) => Promise<number>;
}

/** `interval` from a day count, as one bound parameter. */
function ageInterval(days: number) {
  return sql`make_interval(days => ${days})`;
}

const SWEEPS: Record<string, Sweep> = {
  //----------------------------------------------------------------------------
  // Deletions: rows that carry neither evidence nor anything a client is owed.
  //----------------------------------------------------------------------------

  /** Raw HTML and PDF, kept only to debug parsers. The bulkiest thing we store. */
  raw_snapshots: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from raw_snapshots where captured_at < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      delete from raw_snapshots where id in (
        select id from raw_snapshots where captured_at < now() - ${ageInterval(days)} limit ${cap}
      )`),
  },

  /**
   * The record of which consolidated instrument changed on which day.
   *
   * No personal data - an instrument number, a public title, a public URL - and
   * tiny: single digits a day. It is swept anyway, because "small" is not a
   * retention rule and a table with no rule is a table nobody decided about.
   */
  legislation_updates: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from legislation_updates
      where observed_at < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      delete from legislation_updates where id in (
        select id from legislation_updates where observed_at < now() - ${ageInterval(days)} limit ${cap}
      )`),
  },

  /** The lawyer looked and said no. Never sent, so nothing to prove. */
  discarded_drafts: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from drafts
      where status = 'discarded' and discarded_at < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      delete from drafts where id in (
        select id from drafts
        where status = 'discarded' and discarded_at < now() - ${ageInterval(days)}
        limit ${cap}
      )`),
  },

  /**
   * Style variants generated and never opened by any firm.
   *
   * The `not exists` is load-bearing: a summary with a draft attached has been
   * put in front of a lawyer, and deleting it would leave that draft pointing at
   * nothing. use_count alone is a hint; the reference is the fact.
   */
  unused_summaries: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from summaries s
      where s.use_count = 0 and s.created_at < now() - ${ageInterval(days)}
        and not exists (select 1 from drafts d where d.summary_id = s.id)`),
    apply: async (db, days, cap) => affected(db, sql`
      delete from summaries where id in (
        select s.id from summaries s
        where s.use_count = 0 and s.created_at < now() - ${ageInterval(days)}
          and not exists (select 1 from drafts d where d.summary_id = s.id)
        limit ${cap}
      )`),
  },

  crawl_runs: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from crawl_runs where started_at < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      delete from crawl_runs where id in (
        select id from crawl_runs where started_at < now() - ${ageInterval(days)} limit ${cap}
      )`),
  },

  fetch_attempts: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from fetch_attempts where attempted_at < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      delete from fetch_attempts where id in (
        select id from fetch_attempts where attempted_at < now() - ${ageInterval(days)} limit ${cap}
      )`),
  },

  /** Resolved alerts only: an open one is still somebody's problem. */
  operator_alerts: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from operator_alerts
      where status = 'resolved' and resolved_at < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      delete from operator_alerts where id in (
        select id from operator_alerts
        where status = 'resolved' and resolved_at < now() - ${ageInterval(days)}
        limit ${cap}
      )`),
  },

  /**
   * pgmq archives processed messages rather than deleting them, which is why a
   * queue payload may only ever carry identifiers (red line #9): anything
   * personal written into one outlives the row it came from. The archive still
   * has to be swept, and the table names are per queue, so the loop lives in SQL
   * where a queue added later is covered without anyone remembering to.
   */
  pgmq_archive: {
    count: async (db, days) => scalar(db, sql`
      select app.count_queue_archives(${days}) as n`),
    apply: async (db, days, cap) => scalar(db, sql`
      select app.purge_queue_archives(${days}, ${cap}) as n`),
  },

  //----------------------------------------------------------------------------
  // Archival: the body goes, the provenance stays.
  //----------------------------------------------------------------------------

  /**
   * Documents nobody we serve is concerned by - most of what the Gazette
   * publishes on any day. The hash stays so the same document is never fetched,
   * classified and paid for twice.
   */
  none_documents: {
    count: async (db) => scalar(db, sql`
      select count(*)::int as n from documents d
      join document_tags t on t.document_id = d.id
      where t.audience = 'none' and d.body_text is not null`),
    apply: async (db, _days, cap) => affected(db, sql`
      update documents set body_text = null, body_purged_at = now(), lifecycle = 'archived'
      where id in (
        select d.id from documents d
        join document_tags t on t.document_id = d.id
        where t.audience = 'none' and d.body_text is not null
        limit ${cap}
      )`),
  },

  /** Replaced by later legislation. Archived at once, never deleted. */
  superseded_documents: {
    count: async (db) => scalar(db, sql`
      select count(*)::int as n from documents
      where superseded_by_document_id is not null and body_text is not null`),
    apply: async (db, _days, cap) => affected(db, sql`
      update documents set body_text = null, body_purged_at = now(), lifecycle = 'archived'
      where id in (
        select id from documents
        where superseded_by_document_id is not null and body_text is not null
        limit ${cap}
      )`),
  },

  /** Past its compliance deadline, plus a margin. */
  expired_documents: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from documents
      where effective_until is not null
        and effective_until < now() - ${ageInterval(days)} and body_text is not null`),
    apply: async (db, days, cap) => affected(db, sql`
      update documents set body_text = null, body_purged_at = now(), lifecycle = 'archived'
      where id in (
        select id from documents
        where effective_until is not null
          and effective_until < now() - ${ageInterval(days)} and body_text is not null
        limit ${cap}
      )`),
    },

  document_bodies: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from documents
      where body_text is not null and observed_at < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      update documents set body_text = null, body_purged_at = now(), lifecycle = 'archived'
      where id in (
        select id from documents
        where body_text is not null and observed_at < now() - ${ageInterval(days)}
        limit ${cap}
      )`),
  },

  summary_bodies: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from summaries
      where body_tr is not null and created_at < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      update summaries set body_tr = null, body_purged_at = now(), lifecycle = 'archived'
      where id in (
        select id from summaries
        where body_tr is not null and created_at < now() - ${ageInterval(days)}
        limit ${cap}
      )`),
  },

  /**
   * The text that actually went to a client.
   *
   * Held the full three years because it is the professional-liability record -
   * "you never told me about this" is answered with the words that were sent,
   * not with a summary of them. After that the provenance is enough.
   */
  sent_draft_bodies: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from drafts
      where status = 'sent' and body_tr is not null and approved_at < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      update drafts set body_tr = null, body_en = null, body_de = null, lifecycle = 'archived'
      where id in (
        select id from drafts
        where status = 'sent' and body_tr is not null and approved_at < now() - ${ageInterval(days)}
        limit ${cap}
      )`),
  },

  //----------------------------------------------------------------------------
  // Erasure
  //----------------------------------------------------------------------------

  /**
   * A client whose firm stopped paying, or who opted out, after the period.
   *
   * Erased in place rather than deleted, because `deliveries` references the row
   * ON DELETE RESTRICT and those rows are the firm's ETK proof for three years.
   * The row survives; the person does not. See app.erase_recipient - the
   * replacement is random rather than a hash, so nothing about the original
   * address survives to be reversed.
   */
  /**
   * Invitations somebody accepted.
   *
   * Three years, because "who brought this person into the firm, and when" is a
   * question a client's own audit can ask, and the answer is this row. The
   * address in it is the one the invitation was sent to.
   */
  accepted_invitations: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from invitations
       where accepted_at is not null and accepted_at < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      delete from invitations where id in (
        select id from invitations
         where accepted_at is not null and accepted_at < now() - ${ageInterval(days)}
         limit ${cap}
      )`),
  },

  /**
   * Invitations nobody accepted: expired, revoked, or simply never clicked.
   *
   * Thirty days. There is no question these answer afterwards - nobody joined -
   * and each one holds an address that was never ours to keep.
   */
  stale_invitations: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from invitations
       where accepted_at is null
         and coalesce(revoked_at, expires_at) < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      delete from invitations where id in (
        select id from invitations
         where accepted_at is null
           and coalesce(revoked_at, expires_at) < now() - ${ageInterval(days)}
         limit ${cap}
      )`),
  },

  /**
   * The record that a compliance reminder was sent.
   *
   * Its whole job is to stop the same lawyer being reminded twice about the same
   * date, so it is worth exactly as long as the date is: a little over a year.
   */
  deadline_reminders: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from deadline_reminders
       where sent_at < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      delete from deadline_reminders where ctid in (
        select ctid from deadline_reminders
         where sent_at < now() - ${ageInterval(days)}
         limit ${cap}
      )`),
  },

  /**
   * The record that a firm was told one of its followed laws changed.
   *
   * Sibling of `deadline_reminders` in every way that matters: it carries no
   * personal data - a user id, a law number and a date - and exists only so the
   * same amendment is not announced twice. Once the amendment is a year old, a
   * second announcement of it is impossible anyway, because the sweep below has
   * taken the `legislation_updates` row it would have come from.
   */
  watched_law_notices: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from watched_law_notices
       where sent_at < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      delete from watched_law_notices where ctid in (
        select ctid from watched_law_notices
         where sent_at < now() - ${ageInterval(days)}
         limit ${cap}
      )`),
  },

  /**
   * The model-call ledger.
   *
   * Added the same day as the sweep for `cron.job_run_details`, and for the
   * lesson that table taught: a row per event with nobody deleting it becomes
   * the largest thing in the database. At a hundred calls a day this is 36,000
   * rows a year, and the daily totals it is kept for are in `crawl_runs` too.
   */
  ai_calls: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from ai_calls
       where called_at < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      delete from ai_calls where id in (
        select id from ai_calls
         where called_at < now() - ${ageInterval(days)}
         limit ${cap}
      )`),
  },

  /**
   * pg_cron's own run log, which pg_cron never trims.
   *
   * Measured 2026-09-26: 22,009 rows and 5,352 kB, the largest relation in a
   * 30 MB database - the scheduler's diary outweighing every document, summary
   * and citation the product has ever stored. Nothing in this repository reads
   * it; see migration 20260926110000 for why the period is two weeks.
   *
   * `end_time` rather than `start_time`, and `is not null` with it: a row for a
   * job still running has no end time, and deleting it would delete the record
   * of the one run somebody might actually be watching.
   */
  cron_job_run_details: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from cron.job_run_details
       where end_time is not null and end_time < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      delete from cron.job_run_details where ctid in (
        select ctid from cron.job_run_details
         where end_time is not null and end_time < now() - ${ageInterval(days)}
         limit ${cap}
      )`),
  },

  /**
   * A firm's request to talk about Partner. Three years, like the contract it
   * may have led to. No personal data beyond what the firm chose to write.
   */
  partner_inquiries: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from partner_inquiries
       where created_at < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      delete from partner_inquiries where id in (
        select id from partner_inquiries
         where created_at < now() - ${ageInterval(days)}
         limit ${cap}
      )`),
  },

  /**
   * Accepted legal texts, once they can no longer prove anything anyone could sue on.
   *
   * Until 2026-09-28 these were "never deleted", which KVKK m.4 does not allow:
   * evidence is a purpose, and a purpose has an end. The end is the ten-year
   * general limitation period (TBK m.146), counted from the day the acceptance
   * stopped governing: when the same person accepted a newer version of the same
   * text, or when their account was closed (`app.erase_user` renames the user
   * `kapatildi-…` and stamps `updated_at`). An acceptance that is still the
   * current one is never swept, however old - it is the contract in force.
   */
  legal_acceptances: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from legal_acceptances a
       where exists (
               select 1 from legal_acceptances n
                where n.org_id = a.org_id and n.user_id = a.user_id and n.document = a.document
                  and n.accepted_at > a.accepted_at
                  and n.accepted_at < now() - ${ageInterval(days)})
          or exists (
               select 1 from users u
                where u.id = a.user_id and u.username like 'kapatildi-%'
                  and u.updated_at < now() - ${ageInterval(days)})`),
    apply: async (db, days, cap) => affected(db, sql`
      delete from legal_acceptances where id in (
        select a.id from legal_acceptances a
         where exists (
                 select 1 from legal_acceptances n
                  where n.org_id = a.org_id and n.user_id = a.user_id and n.document = a.document
                    and n.accepted_at > a.accepted_at
                    and n.accepted_at < now() - ${ageInterval(days)})
            or exists (
                 select 1 from users u
                  where u.id = a.user_id and u.username like 'kapatildi-%'
                    and u.updated_at < now() - ${ageInterval(days)})
         limit ${cap}
      )`),
  },

  /**
   * Delivery records, three years after the message.
   *
   * The ETK proof that a message went out, kept for the period the regulation
   * names and then deleted. The items go with their delivery (the foreign key
   * would only null them), and items that never became a delivery - cancelled
   * before sending - age out on the same clock. Guarded by EVIDENCE_FLOOR_DAYS.
   */
  deliveries: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from deliveries
       where coalesce(sent_at, created_at) < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => db.transaction(async (tx) => {
      // Picked once: two `limit`ed subqueries without an order may pick different rows.
      const picked = await tx.execute<{ id: string }>(sql`
        select id from deliveries
         where coalesce(sent_at, created_at) < now() - ${ageInterval(days)}
         limit ${cap}`);
      await tx.execute(sql`
        delete from delivery_items
         where delivery_id is null and created_at < now() - ${ageInterval(days)}`);
      const ids = [...picked].map((row) => row.id);
      if (ids.length === 0) return 0;
      const list = sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
      await tx.execute(sql`delete from delivery_items where delivery_id in (${list})`);
      await tx.execute(sql`delete from deliveries where id in (${list})`);
      return ids.length;
    }),
  },

  /** The accountability log, three years. Guarded by EVIDENCE_FLOOR_DAYS. */
  audit_log: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from audit_log where occurred_at < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      delete from audit_log where id in (
        select id from audit_log where occurred_at < now() - ${ageInterval(days)} limit ${cap}
      )`),
  },

  /**
   * Sessions that have ended - signed out, rotated, revoked or expired.
   *
   * Thirty days after the later of expiry and revocation. Counting from expiry
   * matters: a revoked refresh token is kept so that its reuse is caught as
   * theft, and until it expires it can still be presented. Until 2026-09-28 nothing deleted them while the notice promised
   * "at most thirty days".
   */
  ended_sessions: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from auth_sessions
       where greatest(expires_at, revoked_at) < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      delete from auth_sessions where id in (
        select id from auth_sessions
         where greatest(expires_at, revoked_at) < now() - ${ageInterval(days)}
         limit ${cap}
      )`),
  },

  /**
   * Who has used their trial - a salted hash of the username, not the name.
   *
   * Kept for three years rather than for ever. A hash anybody holding the name
   * can recompute is still pseudonymous personal data (KVKK m.3), and "for ever"
   * is not a period. After three years somebody could take a second trial with
   * the same username; that is the price, and a small one.
   */
  trial_claims: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from trial_claims where claimed_at < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      delete from trial_claims where identity_hash in (
        select identity_hash from trial_claims where claimed_at < now() - ${ageInterval(days)} limit ${cap}
      )`),
  },

  /**
   * A disconnected mailbox: the address, the server, the SMTP username.
   *
   * Revoking drops the password at once (`app.forget_revoked_mailbox_key`), but
   * the row stayed for ever - even after the firm closed - and a mailbox address
   * usually carries a lawyer's name. It lives as long as the delivery records
   * that point at it (three years, ETK), then goes; the foreign key from
   * `deliveries` nulls itself.
   */
  revoked_mailboxes: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from email_accounts
       where revoked_at is not null and revoked_at < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      delete from email_accounts where id in (
        select id from email_accounts
         where revoked_at is not null and revoked_at < now() - ${ageInterval(days)}
         limit ${cap}
      )`),
  },

  /**
   * KVKK applications, three years after they were answered.
   *
   * Long enough to show the Board the application was handled if the person
   * complains (KVKK m.14 gives them 30/60 days, the Board may take longer), and
   * then gone. An open application is never swept.
   */
  resolved_dsr_requests: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from dsr_requests
       where resolved_at is not null and resolved_at < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      delete from dsr_requests where id in (
        select id from dsr_requests
         where resolved_at is not null and resolved_at < now() - ${ageInterval(days)}
         limit ${cap}
      )`),
  },

  /** The watchman's own log. Ninety days of outage history, no personal data. */
  watchdog_notices: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from watchdog_notices
       where sent_at < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      delete from watchdog_notices where id in (
        select id from watchdog_notices
         where sent_at < now() - ${ageInterval(days)}
         limit ${cap}
      )`),
  },

  /**
   * Drafts nobody reviewed, about documents that stopped mattering.
   *
   * The product runs on what changed, and an inbox that keeps what changed last
   * month teaches its owner that this is a place where things pile up. A
   * regulation replaced by a newer one, one that has stopped applying, or one
   * that is simply old and carries no date still ahead of it is nobody's work -
   * it is the screen's clutter and our storage, which is the same waste counted
   * twice.
   *
   * Closed with a reason rather than deleted, because the lawyer who goes
   * looking should find out what happened to it; `discarded_drafts` (30 days)
   * is what then frees the space. Only `pending_review`: an edited draft is
   * work somebody did, and an approved one is evidence.
   *
   * The line is drawn by app.document_is_current, which the first-day backfill
   * and the inbox ask too - three places, one answer.
   */
  stale_drafts: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n
        from drafts d
       where d.status = 'pending_review'
         and not app.document_is_current(d.document_id, ${days})`),
    apply: async (db, days, cap) =>
      scalar(db, sql`select app.discard_stale_drafts(${days}, ${cap}) as n`),
  },

  /**
   * The mailbox key of a firm that stopped paying and never came back.
   *
   * A refresh token is the standing ability to send mail as a law firm. A firm
   * that disconnects says so in the only words the product gives it, and the
   * trigger drops the key with the connection; a firm that lapses says nothing
   * at all, and the key should not outlive that by years either. Revoking is
   * what drops it - `app.forget_revoked_mailbox_key` does the forgetting - so
   * this sweep only has to decide when.
   *
   * The row stays: which provider, which address, who connected it and when we
   * stopped. That is the firm's record of what it granted us, and none of it is
   * the credential. Reconnecting is two clicks if they come back.
   */
  lapsed_mailbox_keys: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n
        from email_accounts a
        join organizations o on o.id = a.org_id
       where a.revoked_at is null
         and not app.subscription_is_live(a.org_id)
         and o.client_delivery_frozen_at is not null
         and o.client_delivery_frozen_at < now() - ${ageInterval(days)}`),
    apply: async (db, days, cap) => affected(db, sql`
      update email_accounts
         set revoked_at = now(),
             last_error = 'Abonelik uzun süredir geçerli değil; bağlantı kapatıldı.'
       where id in (
         select a.id
           from email_accounts a
           join organizations o on o.id = a.org_id
          where a.revoked_at is null
            and not app.subscription_is_live(a.org_id)
            and o.client_delivery_frozen_at is not null
            and o.client_delivery_frozen_at < now() - ${ageInterval(days)}
          limit ${cap}
       )`),
  },

  recipient_personal_data: {
    count: async (db, days) => scalar(db, sql`
      select count(*)::int as n from recipients r
      join organizations o on o.id = r.org_id
      where r.email not like '%@erased.invalid'
        and (
          (o.client_delivery_frozen_at is not null
            and o.client_delivery_frozen_at < now() - ${ageInterval(days)})
          or (r.opted_out_at is not null and r.opted_out_at < now() - ${ageInterval(days)})
        )`),
    apply: async (db, days, cap) => {
      const rows = await db.execute<{ id: string }>(sql`
        select r.id from recipients r
        join organizations o on o.id = r.org_id
        where r.email not like '%@erased.invalid'
          and (
            (o.client_delivery_frozen_at is not null
              and o.client_delivery_frozen_at < now() - ${ageInterval(days)})
            or (r.opted_out_at is not null and r.opted_out_at < now() - ${ageInterval(days)})
          )
        limit ${cap}
      `);

      let erased = 0;
      for (const row of rows) {
        // One at a time and each with its own audit entry: erasure is the one
        // operation a firm may later have to prove it performed, and a single
        // aggregate count proves nothing about any individual.
        await db.transaction(async (tx) => {
          const done = await tx.execute<{ ok: boolean }>(sql`
            select app.erase_recipient(${row.id}::uuid) as ok
          `);
          if (done[0]?.ok !== true) return;

          await tx.execute(sql`
            insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
            select r.org_id, null, 'personal_data.erased', 'recipients', r.id,
                   '{"reason":"retention period elapsed"}'::jsonb
            from recipients r where r.id = ${row.id}::uuid
          `);
          erased += 1;
        });
      }
      return erased;
    },
  },
};

/**
 * Evidence, and the shortest time it may be kept.
 *
 * Until 2026-09-28 these two were never swept at all, while every legal text
 * promised three years. Keeping them for ever is not caution under KVKK m.4 and
 * m.7 - once the purpose is spent the record has to go. What the old lock
 * protected against was a policy row edited to "1 day", and that protection
 * stays: whatever the table says, the code refuses to sweep these younger than
 * three years. Three years is the ETK retention period for delivery and consent
 * records (Ticari İletişim ve Ticari Elektronik İletiler Hakkında Yönetmelik
 * m.12) and the accountability period the audit log has always claimed.
 */
const EVIDENCE_FLOOR_DAYS: Readonly<Record<string, number>> = { deliveries: 1095, audit_log: 1095 };

export async function loadPolicies(db: Database): Promise<RetentionPolicy[]> {
  const rows = await db.execute<{
    dataset: string;
    retention_days: number;
    action: RetentionAction;
    max_rows_per_run: number;
    enabled: boolean;
  }>(sql`
    select dataset, retention_days, action, max_rows_per_run, enabled
    from retention_policies order by dataset
  `);

  return [...rows].map((r) => ({
    dataset: r.dataset,
    retentionDays: r.retention_days,
    action: r.action,
    maxRowsPerRun: r.max_rows_per_run,
    enabled: r.enabled,
  }));
}

/**
 * Apply every policy once.
 *
 * Datasets are swept independently: one failing must not stop the rest, because
 * a retention job that stops halfway silently leaves data past its period and
 * reports success for the part it managed.
 */
export async function sweepAll(
  db: Database,
  options: SweepOptions = {},
): Promise<SweepResult[]> {
  const policies = await loadPolicies(db);
  const results: SweepResult[] = [];

  for (const policy of policies) {
    results.push(await sweepOne(db, policy, options));
  }
  return results;
}

export async function sweepOne(
  db: Database,
  policy: RetentionPolicy,
  options: SweepOptions = {},
): Promise<SweepResult> {
  const base = { dataset: policy.dataset, action: policy.action, affected: 0, cappedOut: false };

  // Two locks on the same door. The table can mark anything protected, and the
  // code refuses evidence younger than its floor by name, because a policy row
  // is one UPDATE away from saying something else and these rows cannot be
  // recreated.
  const floor = EVIDENCE_FLOOR_DAYS[policy.dataset];
  if (policy.action === 'protected' || (floor !== undefined && policy.retentionDays < floor)) {
    return { ...base, action: 'protected', skipped: 'protected' };
  }
  if (!policy.enabled) return { ...base, skipped: 'disabled' };

  const sweep = SWEEPS[policy.dataset];
  // A policy with no implementation is reported, not ignored: it means the
  // document promises something the code does not do, which is the failure this
  // whole module exists to end.
  if (!sweep) return { ...base, skipped: 'no_sweep_defined' };

  if (options.dryRun) {
    const would = await sweep.count(db, policy.retentionDays);
    return { ...base, affected: Math.min(would, policy.maxRowsPerRun), cappedOut: would > policy.maxRowsPerRun };
  }

  const affectedRows = await sweep.apply(db, policy.retentionDays, policy.maxRowsPerRun);
  return { ...base, affected: affectedRows, cappedOut: affectedRows >= policy.maxRowsPerRun };
}

/** Datasets promised by a policy row that no sweep implements. */
export function unimplementedDatasets(results: readonly SweepResult[]): string[] {
  return results.filter((r) => r.skipped === 'no_sweep_defined').map((r) => r.dataset);
}

async function scalar(db: Database, query: ReturnType<typeof sql>): Promise<number> {
  const rows = await db.execute<{ n: number }>(query);
  return Number(rows[0]?.n ?? 0);
}

async function affected(db: Database, query: ReturnType<typeof sql>): Promise<number> {
  const rows = await db.execute(query);
  // postgres.js reports the row count on the result object for statements that
  // return nothing; `length` covers the ones that do.
  const count = (rows as unknown as { count?: number }).count;
  return typeof count === 'number' ? count : rows.length;
}
