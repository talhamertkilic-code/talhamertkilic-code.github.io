-- Watch the statutory clock on data-subject requests.
--
-- KVKK gives thirty days to answer. `due_at` has been set on insert since the
-- first migration, and nothing has ever read it - so a request could sit past
-- its deadline indefinitely with the deadline recorded and unwatched, which is
-- arguably worse than not recording it.
--
-- Daily rather than hourly: this is a thirty-day clock, and an alert that
-- repeats every hour for a week is an alert somebody mutes before the deadline
-- it was warning about arrives.

SELECT cron.schedule(
  'dsr-deadlines', '0 9 * * *',
  $cron$ SELECT app.enqueue('notify', jsonb_build_object('job', 'dsr-deadlines')); $cron$
);
