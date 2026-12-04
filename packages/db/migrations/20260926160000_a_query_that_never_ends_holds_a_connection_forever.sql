-- Timeouts on our two roles, which had none.
--
-- Measured 2026-09-26 while reviewing the platform for launch:
--
--   statement_timeout                    2min   (database default)
--   idle_in_transaction_session_timeout   0     (never)
--   lock_timeout                          0     (never)
--
-- and neither `mr_app` nor `postgres` overrode any of them. Supabase sets them
-- for its own roles - `anon` 3s, `authenticated` 8s, `supabase_auth_admin` gets a
-- 60s idle-in-transaction limit - and ours inherited the permissive defaults.
--
-- Each of the three is a different outage.
--
-- **statement_timeout.** The API holds three connections per pool by deliberate
-- choice (apps/api/src/main.ts: fifteen session-pooler slots shared with the
-- worker). A query allowed to run for two minutes holds one of those three for
-- two minutes; three of them and the API serves nobody, while every request
-- queues behind a pool that is not coming back. Eight seconds matches what
-- Supabase gives `authenticated`, and an API request slower than that is a bug
-- to fix rather than a wait to honour.
--
-- **idle_in_transaction_session_timeout.** This is the classic one. A transaction
-- left open - a worker killed between statements, a handler that throws past its
-- commit - holds its locks and, worse, holds back the oldest transaction id, so
-- autovacuum cannot clean *any* table in the database. The symptom arrives days
-- later as unexplained bloat and a slow database, and the cause is a session
-- nobody is using. Nothing legitimate here idles inside a transaction: the
-- longest thing between two statements is a ~100ms scrypt verification.
--
-- **lock_timeout.** Measured today, at cost: `db:migrate` ran while the live test
-- suite was mid-flight, a `DROP INDEX` queued for ACCESS EXCLUSIVE behind a
-- reader, and every reader that arrived after it queued behind the DDL. Three
-- test files stalled for 370 seconds and reported failures that had nothing to do
-- with their subject. With a lock timeout the DDL gives up, the migration fails
-- cleanly and re-runnably, and no reader ever queues. Failing fast is the right
-- direction for a lock nobody is going to get.
--
-- These are role settings rather than database settings on purpose: the database
-- default is Supabase's to change, and a role setting says which of *our*
-- connections it applies to.

--------------------------------------------------------------------------------
-- The API's role
--------------------------------------------------------------------------------
-- Tight, because everything it does is one HTTP request's worth of work.

ALTER ROLE mr_app SET statement_timeout = '8s';
ALTER ROLE mr_app SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE mr_app SET lock_timeout = '3s';
-- Cheap observability: anything over a second from a request path is worth a log
-- line, and there was no slow-query logging at all.
ALTER ROLE mr_app SET log_min_duration_statement = '1s';

--------------------------------------------------------------------------------
-- The worker's role, which is also the migration role
--------------------------------------------------------------------------------
-- No `statement_timeout`: this role runs the retention sweep, which deletes
-- twenty thousand rows in a statement, and `db:migrate`, which rewrites indexes.
-- A ceiling low enough to protect a request path would break both, and the work
-- is unattended anyway - nobody is waiting on it.
--
-- The other two still apply. A crawl pass is minutes long, but those minutes are
-- HTTP and model calls *between* transactions, not inside one.

ALTER ROLE postgres SET idle_in_transaction_session_timeout = '5min';
ALTER ROLE postgres SET lock_timeout = '10s';
ALTER ROLE postgres SET log_min_duration_statement = '5s';
