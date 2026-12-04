-- The operations brain: its hands and its memory (2026-09-21).
--
-- Until now the operations view could only look. The one thing an operator could
-- change - crawl a source now - went through Telegram, and everything else
-- (closing a stale alert, reopening a suspended source, resetting a breaker the
-- institution has recovered from) meant a hand-written UPDATE in a SQL console:
-- unaudited, easy to get subtly wrong, and refused outright by a careful tool.
-- This morning a false alarm raised by a test could not be closed for exactly
-- that reason.
--
-- So interventions become a short, fixed list of named actions, each written
-- down here: who did it, on whose word, to what, and how it went. The list is a
-- CHECK rather than a convention - a new kind of intervention is a migration,
-- reviewed like any other change to what the running system may be told to do.
--
-- Nothing tenant-shaped goes in: targets are source keys, domains, alert keys,
-- queue message numbers. `reason` is the instruction the action was carried out
-- on - "the user said: close the test alarm" - which is what makes an
-- intervention by Claude accountable to the person who asked for it.

CREATE TABLE public.ops_interventions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  happened_at timestamptz NOT NULL DEFAULT now(),
  -- operator: a person at the terminal or the panel; claude: Claude Code acting
  -- on that person's instruction; telegram: a command from the operators' chat.
  actor       text NOT NULL CHECK (actor IN ('operator', 'claude', 'telegram')),
  action      text NOT NULL CHECK (action IN (
                'alert-resolve', 'source-crawl', 'source-pause', 'source-resume',
                'breaker-reset', 'dead-letter-retry', 'deliveries-sweep', 'watchdog-run')),
  target      text NOT NULL CHECK (char_length(target) BETWEEN 1 AND 200),
  reason      text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 5 AND 500),
  outcome     text NOT NULL CHECK (outcome IN ('done', 'refused', 'failed')),
  detail      jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX ops_interventions_recent_idx ON public.ops_interventions (happened_at DESC);

-- Operators' ground, like operator_alerts: the owner connection writes and reads
-- it, the API role never touches it, and no policy exists for anyone else.
ALTER TABLE public.ops_interventions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ops_interventions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ops_interventions FROM PUBLIC, anon, authenticated, mr_app;

COMMENT ON TABLE public.ops_interventions IS
  'Çalışan sisteme yapılan her müdahale: kim, kimin sözüyle, neye, sonuç. Kiracı verisi yok.';

-- What each worker is configured to do, said by the worker itself.
--
-- The panel has been guessing at the worker's settings from the outside -
-- whether mail is configured, whether paid work is paused, whether anything
-- watches for its death. The worker knows; it now says so with every heartbeat,
-- and a setting that changed is visible within a minute instead of at the next
-- incident. Flags only: never a value, never a secret.
ALTER TABLE public.worker_heartbeats
  ADD COLUMN detail jsonb NOT NULL DEFAULT '{}'::jsonb;
