-- The two logs that grow forever, and one alert that was about to fire.
--
-- Measured on the live database (2026-09-26), after eighteen days of running:
--
--   cron.job_run_details   22,009 rows, 5,352 kB   <- largest relation we have
--   whole database                      30 MB
--
-- pg_cron writes one row per job run and removes none of them, so the log of
-- the scheduler is now larger than everything the product actually knows: every
-- document, every summary, every citation, put together. At eighteen cron jobs
-- it grows by roughly 1,600 rows a day, forever, and its inserts were already
-- 3.4% of total database time.
--
-- Nothing in this repository reads it - the only reader is the Supabase
-- dashboard's cron history - so the period is set by one question: how far back
-- does somebody look when asking "did the nightly job run every night?" Two
-- weeks answers that, covers a weekly pattern with room either side, and holds
-- the table at about the size it is today instead of ten times that by spring.
--
-- The second row here is one I owed from this morning: 20260926100000 gave
-- `watched_law_notices` a retention policy and no sweep behind it. That is
-- precisely the gap `alertOnGaps` exists to catch, so tonight's sweep would
-- have raised "saklama politikası var ama kodu yok" against my own migration.
-- The code is in packages/db/src/retention.ts; the row is here so the two
-- arrive together.

INSERT INTO retention_policies (dataset, retention_days, action, rationale_tr, max_rows_per_run) VALUES
  ('cron_job_run_details', 14, 'delete',
   'pg_cron''ın kendi çalıştırma günlüğü. Kişisel veri taşımaz; hiçbir kodumuz okumaz. İki hafta, "gece işi her gece koştu mu?" sorusuna cevap vermeye yeter ve tabloyu bugünkü boyutunda tutar — pg_cron kendi satırlarını hiç silmez.',
   20000)
ON CONFLICT (dataset) DO UPDATE
  SET retention_days = excluded.retention_days,
      action = excluded.action,
      rationale_tr = excluded.rationale_tr,
      max_rows_per_run = excluded.max_rows_per_run;

-- A cap of 20,000 rather than the usual few thousand: the first run has a
-- backlog of eighteen days to clear and this table has no foreign keys, no
-- triggers and no RLS, so a large delete here costs one sequential scan and
-- nothing else. A cap that cannot clear its own backlog would raise the
-- "süpürme tavana çarptı" alert every night and teach the operator to ignore it.
