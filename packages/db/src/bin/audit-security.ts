import postgres from 'postgres';

/**
 * The security questions, asked against the live database.
 *
 * A schema is only as safe as the last migration, and the mistakes that matter
 * here are ones nothing else notices: a table that quietly ends up without a
 * policy, a grant that widens, a foreign key nobody can look up. The unit tests
 * read the migration text and can only see what was written; this reads what is
 * actually there.
 *
 * Every finding below is either a real problem or is listed as accepted with the
 * reason. That distinction is the point: an audit that reports twenty things
 * every run is an audit nobody reads, so a decision made once stays made and
 * only new findings show up.
 *
 *   npm run db:audit
 */

interface Finding {
  check: string;
  detail: string;
}

/**
 * Findings reviewed and deliberately left alone.
 *
 * Keyed by `check:detail`, so a *different* instance of the same check still
 * surfaces. Removing an entry makes the finding reappear, which is how a
 * decision gets revisited rather than forgotten.
 */
const ACCEPTED = new Map<string, string>([
  [
    'tenant-table-without-policy:trial_claims',
    'Deliberate, and the point of the table: it is not tenant data. A trial is claimable once per mailbox and the claim has to outlive the account, so the row must survive the organisation being deleted - org_id is a nullable support breadcrumb, not ownership. RLS is enabled and FORCED with no policy at all, so nothing reads it except the SECURITY DEFINER functions that claim against it.',
  ],
  [
    'audit-log-writable:postgres may UPDATE',
    'postgres owns the table; an owner can always re-grant itself, so revoking is theatre. The rule that matters - mr_app cannot - holds.',
  ],
  [
    'audit-log-writable:postgres may DELETE',
    'Same, and the retention job deletes aged-out rows as the owner by design.',
  ],
  [
    'audit-log-writable:postgres may TRUNCATE',
    'Same again: an owner privilege that cannot meaningfully be removed.',
  ],
  // Foreign keys whose referencing side is never walked, or whose table is small
  // enough that a sequential scan is cheaper than an index nobody reads. An
  // index has a write cost on every insert; adding one "just in case" is not free.
  ['unindexed-fk:drafts.drafts_document_id_documents_id_fk', 'Never queried by document alone; drafts is read by org and status.'],
  ['unindexed-fk:drafts.drafts_approved_by_user_id_users_id_fk', 'ON DELETE SET NULL; users are effectively never deleted.'],
  ['unindexed-fk:draft_recipients.draft_recipients_decided_by_user_id_users_id_fk', 'ON DELETE SET NULL; users are effectively never deleted.'],
  ['unindexed-fk:draft_revisions.draft_revisions_edited_by_user_id_users_id_fk', 'ON DELETE SET NULL; users are effectively never deleted.'],
  ['unindexed-fk:email_accounts.email_accounts_connected_by_user_id_fkey', 'One row per firm.'],
  // The deletion convention's actor columns (20260925104000). Every one of them
  // answers "who removed this row?" and none of them is ever a lookup path: the
  // question is asked of a row somebody already has in front of them. All are
  // ON DELETE SET NULL onto `users`, which is a table nothing deletes from -
  // closing an account pseudonymises the row rather than removing it.
  ['unindexed-fk:calendar_feeds.calendar_feeds_deleted_by_user_id_fkey', 'One row per firm; ON DELETE SET NULL onto a table nothing deletes from.'],
  ['unindexed-fk:email_accounts.email_accounts_revoked_by_user_id_fkey', 'One live row per firm; same as connected_by_user_id above.'],
  ['unindexed-fk:invitations.invitations_revoked_by_user_id_fkey', 'Read by org and token, never by who revoked it; retention clears the table.'],
  ['unindexed-fk:organizations.organizations_closed_by_user_id_fkey', 'Asked of one firm at a time, and only after it is closed.'],
  ['unindexed-fk:recipients.recipients_deleted_by_user_id_fkey', 'Recipients are read by org and email; the deleter is shown beside a row already in hand.'],
  ['unindexed-fk:watched_laws.watched_laws_deleted_by_user_id_fkey', 'Read by org, and at most two hundred rows per firm.'],
  ['unindexed-fk:operator_alerts.operator_alerts_source_id_sources_id_fk', 'Small table, triaged by status and severity.'],
  ['unindexed-fk:org_sources.org_sources_source_id_sources_id_fk', 'Covered by the index on (org_id, is_enabled); at most 23 rows per firm.'],
  ['unindexed-fk:subscriptions.subscriptions_plan_id_plans_id_fk', 'One row per firm, three plans.'],
  // The same-firm keys (20260913170000). They exist to refuse a row, not to be
  // looked up by: recipients are soft-deleted and neither side's key ever changes,
  // so the referenced row is never deleted or updated in a way that would scan.
  ['unindexed-fk:draft_recipients.draft_recipients_recipient_same_firm_fk', 'Integrity, not a lookup path: recipients are soft-deleted and (org_id, id) never changes.'],
  ['unindexed-fk:delivery_items.delivery_items_recipient_same_firm_fk', 'Same.'],
  ['unindexed-fk:deliveries.deliveries_recipient_same_firm_fk', 'Same.'],
  ['unindexed-fk:calendar_feeds.calendar_feeds_created_by_user_id_fkey', 'One row per firm; ON DELETE SET NULL, and users are effectively never deleted.'],
  ['unindexed-fk:delivery_items.delivery_items_draft_same_firm_fk', 'The cascade from a deleted draft finds its rows through the unique (draft_id, recipient_id) index; org_id is checked on the rows it finds.'],
]);

async function run(databaseUrl: string): Promise<number> {
  const sql = postgres(databaseUrl, { max: 1 });
  const findings: Finding[] = [];
  const accepted: Finding[] = [];

  const record = (check: string, detail: string): void => {
    const finding = { check, detail };
    (ACCEPTED.has(`${check}:${detail}`) ? accepted : findings).push(finding);
  };

  try {
    // Tenant isolation. A public table without RLS is one bug away from being
    // readable by whoever reaches the database next.
    for (const row of await sql<{ relname: string }[]>`
      select c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and not c.relrowsecurity and c.relname <> '_migrations'
      order by 1
    `) {
      record('table-without-rls', row.relname);
    }

    // A table carrying org_id and no policy is the single most damaging mistake
    // available here: one firm reading another's client list.
    for (const row of await sql<{ relname: string }[]>`
      select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attname = 'org_id' and a.attnum > 0
      where n.nspname = 'public' and c.relkind = 'r'
        and not exists (select 1 from pg_policy p where p.polrelid = c.oid)
      order by 1
    `) {
      record('tenant-table-without-policy', row.relname);
    }

    /*
     * A credential the API role can read.
     *
     * Column grants are rebuilt by hand (20260919140000, 20261006130000), and
     * one `GRANT SELECT ON users TO mr_app` puts every column back. That is how
     * it was until 2026-10-06: auth.ts said mr_app held no privilege on the
     * password hashes, and a member could read every colleague's. The list is
     * the columns that are a way in, or a key to one.
     */
    for (const row of await sql<{ col: string }[]>`
      select c.tbl || '.' || c.col as col
      from (values ('users', 'password_hash'),
                   ('users', 'recovery_code_hash'),
                   ('email_accounts', 'smtp_password_ciphertext'),
                   ('password_reset_codes', 'code_hash'),
                   ('auth_sessions', 'token_hash')) as c(tbl, col)
      where has_column_privilege('mr_app', format('public.%I', c.tbl), c.col, 'SELECT')
      order by 1
    `) {
      record('credential-readable-by-app', row.col);
    }

    /*
     * A tenant table that does not force row security.
     *
     * FORCE binds the table's owner to its policies. mr_app is not an owner, so
     * the API is isolated either way; this is about the day a job runs as an
     * owner that does not bypass RLS. Every tenant table forces it, which is
     * exactly why the one that does not is the one that would answer for every
     * firm. Measured on 2026-09-21: org_delivery_settings, 23 of 24.
     */
    for (const row of await sql<{ relname: string }[]>`
      select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attname = 'org_id' and a.attnum > 0 and not a.attisdropped
      where n.nspname = 'public' and c.relkind = 'r'
        and c.relrowsecurity and not c.relforcerowsecurity
      order by 1
    `) {
      record('tenant-table-rls-not-forced', row.relname);
    }

    /*
     * Every tenant table says how a row is removed from it.
     *
     * `deletion_conventions` (20260925104000) is the list, and this is what
     * makes it a rule rather than a document: a table carrying `org_id` that is
     * not named there fails the audit, and a convention naming a column that
     * does not exist fails it too.
     *
     * The entry costs one row and one sentence, and writing it is the point -
     * the cheap path is adding `deleted_at`, and the expensive path is having
     * to say out loud why a table never loses rows. Before this list, the
     * schema had three different words for deleted and four tables with no word
     * at all, and "which rows here are deleted?" had no answer short of reading
     * every table definition.
     */
    for (const row of await sql<{ relname: string }[]>`
      select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attname = 'org_id'
                         and a.attnum > 0 and not a.attisdropped
      where n.nspname = 'public' and c.relkind = 'r'
        and not exists (
          select 1 from public.deletion_conventions d where d.table_name = c.relname
        )
      order by 1
    `) {
      record('table-without-deletion-convention', row.relname);
    }

    for (const row of await sql<{ table_name: string; missing: string }[]>`
      select d.table_name, col.name as missing
      from public.deletion_conventions d
      cross join lateral (values (d.marker_column), (d.actor_column)) as col(name)
      where col.name is not null
        and col.name <> 'NULL'
        and not exists (
          select 1
          from pg_class c
          join pg_namespace n on n.oid = c.relnamespace
          join pg_attribute a on a.attrelid = c.oid and a.attname = col.name
                             and a.attnum > 0 and not a.attisdropped
          where n.nspname = 'public' and c.relname = d.table_name
        )
      order by 1, 2
    `) {
      record('deletion-convention-names-a-missing-column', `${row.table_name}.${row.missing}`);
    }

    // Two functions with one name.
    //
    // Never deliberate here, and the way it happens is a migration that copies
    // an old body to change one line: the copy carries the old signature, so
    // Postgres creates a second function instead of replacing the first, and
    // nothing calls the new one. The migration reads as though the rule
    // changed. It did not. Measured on 2026-09-18 with release_domain_lease -
    // a circuit breaker learned to reopen, in a function the worker never
    // calls, and the freeze stayed exactly where it was.
    for (const row of await sql<{ proname: string; n: number }[]>`
      select p.proname, count(*)::int as n
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app'
      group by p.proname having count(*) > 1
      order by 1
    `) {
      record('function-overloaded', `${row.proname} (${row.n} imza)`);
    }

    // An unpinned search_path lets anyone who can create a schema shadow a table
    // name and have a SECURITY DEFINER function read theirs instead.
    for (const row of await sql<{ proname: string }[]>`
      select p.proname
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app'
        and not exists (
          select 1 from unnest(coalesce(p.proconfig, '{}')) cfg where cfg like 'search_path=%'
        )
      order by 1
    `) {
      record('function-without-search-path', row.proname);
    }

    /*
     * A SECURITY DEFINER function anyone may call.
     *
     * Postgres grants EXECUTE to PUBLIC on every new function, so a definer
     * function is open to anon unless the migration that creates it closes it -
     * and every one here does, except when somebody forgets. Measured on
     * 2026-09-21: two trigger functions from the day before carried the default.
     * Trigger functions cannot be called directly, so those two were not a door;
     * the next forgotten REVOKE may be on one that can.
     */
    for (const row of await sql<{ proname: string; grantee: string }[]>`
      select p.proname, r.rolname as grantee
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      cross join (select 'public' as rolname union all select 'anon' union all select 'authenticated') r
      where n.nspname = 'app' and p.prosecdef
        and has_function_privilege(r.rolname, p.oid, 'EXECUTE')
      order by 1, 2
    `) {
      record('definer-callable-by-public', `${row.proname} -> ${row.grantee}`);
    }

    // Nothing in this product uses Supabase's built-in roles, so a grant to one
    // is reach nothing needs.
    for (const row of await sql<{ table_name: string; grantee: string; privilege_type: string }[]>`
      select distinct table_name, grantee, privilege_type
      from information_schema.role_table_grants
      where table_schema = 'public' and grantee in ('anon', 'authenticated')
      order by 1
    `) {
      record('granted-to-supabase-role', `${row.table_name} -> ${row.grantee} (${row.privilege_type})`);
    }

    // Evidence the application can edit is not evidence. audit_log is the KVKK
    // accountability record; deliveries is the ETK proof a message was sent.
    for (const row of await sql<{ grantee: string; privilege_type: string }[]>`
      select grantee, privilege_type
      from information_schema.role_table_grants
      where table_schema = 'public' and table_name = 'audit_log'
        and privilege_type in ('UPDATE', 'DELETE', 'TRUNCATE')
      order by 1, 2
    `) {
      record('audit-log-writable', `${row.grantee} may ${row.privilege_type}`);
    }

    for (const row of await sql<{ grantee: string; privilege_type: string }[]>`
      select grantee, privilege_type
      from information_schema.role_table_grants
      where table_schema = 'public' and table_name = 'deliveries'
        and grantee <> 'postgres' and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
      order by 1, 2
    `) {
      record('delivery-evidence-writable', `${row.grantee} may ${row.privilege_type}`);
    }

    // An unindexed foreign key turns a delete into a sequential scan and holds a
    // lock while it runs. On the tables that grow, that is an outage.
    for (const row of await sql<{ tbl: string; conname: string }[]>`
      select conrelid::regclass::text as tbl, conname
      from pg_constraint c
      where c.contype = 'f' and connamespace = 'public'::regnamespace
        and not exists (
          select 1 from pg_index i
          where i.indrelid = c.conrelid
            and (i.indkey::smallint[])[0:array_length(c.conkey,1)-1] @> c.conkey
        )
      order by 1, 2
    `) {
      record('unindexed-fk', `${row.tbl}.${row.conname}`);
    }

    /*
     * A touch trigger on a table that has no `updated_at`.
     *
     * `app.touch_updated_at` assigns `NEW.updated_at`, and plpgsql resolves that
     * when the trigger fires rather than when it is created. So CREATE TRIGGER
     * succeeds, the migration applies, the schema looks right, tests that never
     * update the table pass - and the first real UPDATE fails with
     * `column "updated_at" of relation "..." does not exist`.
     *
     * Measured on `invitations`: created with the trigger and without the column,
     * and it took a live revoke to find. Exactly the class this audit exists for -
     * something no compiler and no test sees, because the truth is in the database.
     */
    for (const row of await sql<{ tbl: string; tgname: string }[]>`
      select c.relname as tbl, t.tgname
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
      join pg_proc p on p.oid = t.tgfoid
      where not t.tgisinternal
        and n.nspname = 'public'
        and p.proname = 'touch_updated_at'
        and not exists (
          select 1 from pg_attribute a
          where a.attrelid = c.oid and a.attname = 'updated_at' and a.attnum > 0
            and not a.attisdropped
        )
      order by 1, 2
    `) {
      record('touch-trigger-without-column', `${row.tbl}.${row.tgname}`);
    }
  } finally {
    await sql.end({ timeout: 5 });
  }

  /*
   * An accepted finding that no longer appears.
   *
   * Either the thing was fixed, or it was renamed and the acceptance now covers
   * nothing while the real finding shows under a new name. Both mean the entry
   * is wrong, and a wrong reason is worse than none: for twelve days this list
   * excused an unindexed key as "covered by the unique index on (org_id,
   * summary_id)" - an index that had been dropped. Nothing asked, because an
   * entry that matches nothing was silently ignored.
   */
  const seen = new Set([...findings, ...accepted].map((f) => `${f.check}:${f.detail}`));
  for (const key of ACCEPTED.keys()) {
    if (!seen.has(key)) findings.push({ check: 'stale-acceptance', detail: key });
  }

  for (const f of findings) console.log(`  ISSUE     ${f.check}: ${f.detail}`);
  for (const f of accepted) {
    console.log(`  accepted  ${f.check}: ${f.detail}`);
    console.log(`              ${ACCEPTED.get(`${f.check}:${f.detail}`)}`);
  }

  console.log(
    findings.length === 0
      ? `\nno new findings (${accepted.length} previously accepted)`
      : `\n${findings.length} finding(s) need a decision`,
  );
  return findings.length;
}

const url = process.env['DATABASE_URL'];
if (!url) {
  process.stderr.write('DATABASE_URL is not set\n');
  process.exit(1);
}

run(url)
  .then((count) => process.exit(count === 0 ? 0 : 1))
  .catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
