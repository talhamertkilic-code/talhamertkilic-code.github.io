-- The hourly reader for law references: every document stored before the
-- watch list existed, and any that arrives by a path that did not read it on
-- the way in. Its own file so the job's name is in the migration that runs it.

SELECT cron.schedule(
  'extract-law-refs', '25 * * * *',
  $cron$ SELECT app.enqueue_once('notify', jsonb_build_object('job', 'extract-law-refs')); $cron$
);
