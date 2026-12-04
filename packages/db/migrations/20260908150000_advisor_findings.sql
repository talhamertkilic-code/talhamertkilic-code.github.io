-- Findings from a security review of the applied schema.
--
-- Supabase's own advisor could not be reached in this session, so the questions
-- it asks were asked directly against the database. Four things came back that
-- were worth acting on; the reasoning for each is here rather than in a ticket,
-- because the next person to read this file is the one who needs it.

--------------------------------------------------------------------------------
-- 1. domain_leases had no row-level security
--------------------------------------------------------------------------------
-- It holds no tenant data - one row per institution's domain, with a request
-- count and a circuit-breaker state - so nothing leaks across firms. But
-- `mr_app` was granted SELECT on it while every other table it can read is
-- behind a policy, and "this one is fine because of what happens to be in it"
-- is an argument that stops being true the moment a column is added.
--
-- Read-only for the application, exactly like the source catalogue: the crawler
-- writes through the lease functions, as the owner.

ALTER TABLE domain_leases ENABLE ROW LEVEL SECURITY;

CREATE POLICY crawl_state_read ON domain_leases
  FOR SELECT TO mr_app
  USING (true);

--------------------------------------------------------------------------------
-- 2. oauth_states carried org_id with no policy
--------------------------------------------------------------------------------
-- That was deliberate - RLS on, FORCE on, no policy at all is the strongest
-- possible lock, and `mr_app` holds no table privileges here either - but it
-- reads to a reviewer exactly like a table somebody forgot, which is the same
-- shape as a real mistake.
--
-- The policy below changes nothing in practice: with no GRANT, the application
-- cannot reach the table whatever the policy says, and the two SECURITY DEFINER
-- functions remain the only door. It exists so the intent is stated rather than
-- inferred, and so the isolation regression test covers this table like every
-- other one carrying org_id.

CREATE POLICY org_isolation ON oauth_states
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

COMMENT ON TABLE oauth_states IS
  'OAuth handshakes in flight. No grants to mr_app: the app reaches this only through app.begin_oauth_flow and app.consume_oauth_state, so a query cannot be shaped to read a state hash or a PKCE verifier.';

--------------------------------------------------------------------------------
-- 3. service_role could rewrite the audit log and the delivery evidence
--------------------------------------------------------------------------------
-- Supabase grants its built-in `service_role` full access to public tables. We
-- do not use that role anywhere - the data layer is plain Postgres and Drizzle
-- (CLAUDE.md, portability), and both the API and the worker connect as their own
-- roles - so the grant is reach nothing needs.
--
-- It matters because of which two tables these are. `audit_log` is the KVKK
-- accountability record and is append-only by design; `deliveries` is the ETK
-- proof that a commercial message was sent. Evidence that a service key found in
-- an environment variable could edit is not evidence.

REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM service_role;
REVOKE UPDATE, DELETE, TRUNCATE ON deliveries FROM service_role;

--------------------------------------------------------------------------------
-- 4. Foreign keys with nothing to look them up by
--------------------------------------------------------------------------------
-- Eighteen came back unindexed. Most are harmless: the tables are small, or the
-- direction is never queried, and an index nobody reads is write cost with no
-- return. These six are the ones that are actually walked.

-- Every unsubscribe cancels this recipient's queued items, and the bundler
-- cancels for departed recipients on every run.
CREATE INDEX delivery_items_recipient_idx ON delivery_items (recipient_id);

-- Read before every single send, to check the account's daily ceiling. Partial,
-- because only sent rows count towards it.
CREATE INDEX deliveries_account_sent_idx ON deliveries (email_account_id, sent_at)
  WHERE status = 'sent';

-- Walked when the retention job deletes a recipient: the ON DELETE RESTRICT here
-- is what protects the delivery record, and it has to be checked to be enforced.
CREATE INDEX draft_recipients_recipient_idx ON draft_recipients (recipient_id);

-- fetch_attempts is the largest table in the system by row count - one row per
-- outbound request, forever. Suspending or removing a source would scan all of it.
CREATE INDEX fetch_attempts_source_idx ON fetch_attempts (source_id);

-- Cascades from documents when the retention job purges an old one.
CREATE INDEX raw_snapshots_document_idx ON raw_snapshots (document_id);

-- Set to null when superseding legislation is itself deleted; documents grows
-- without bound until retention archives it.
CREATE INDEX documents_superseded_by_idx ON documents (superseded_by_document_id)
  WHERE superseded_by_document_id IS NOT NULL;
