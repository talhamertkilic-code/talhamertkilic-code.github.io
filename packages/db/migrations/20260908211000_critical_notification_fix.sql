-- A critical instrument could be missed entirely.
--
-- app.due_notifications compared `last_notified_at` against the newest draft of
-- any kind, so the critical rule only fired when the critical draft happened to
-- be the most recent thing waiting. The ordinary sequence breaks it: a routine
-- summary arrives at 09:00 and is notified about, a critical one arrives at
-- 09:30, and the comparison still points at the 09:00 draft - the message that
-- was supposed to skip the digest never goes at all.
--
-- Found by a test that set the scenario up in that order. The daily digest would
-- have caught it the next morning, which is exactly the delay the immediate rule
-- exists to avoid.
--
-- Each rule now compares against the newest draft *it* is about.

CREATE OR REPLACE FUNCTION app.due_notifications(p_now timestamptz DEFAULT now())
RETURNS TABLE (
  user_id       uuid,
  org_id        uuid,
  email         text,
  full_name     text,
  cadence       public.notification_cadence,
  pending_count integer,
  critical_count integer
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH waiting AS (
    SELECT
      d.org_id,
      count(*)::int AS pending_count,
      count(*) FILTER (WHERE t.urgency = 'critical')::int AS critical_count,
      max(d.created_at) AS newest,
      -- The newest *critical* one, so the immediate rule is measured against the
      -- thing it is about rather than against whatever arrived last.
      max(d.created_at) FILTER (WHERE t.urgency = 'critical') AS newest_critical
    FROM public.drafts d
    LEFT JOIN public.document_tags t ON t.document_id = d.document_id
    WHERE d.status IN ('pending_review', 'edited')
    GROUP BY d.org_id
  )
  SELECT
    p.user_id,
    p.org_id,
    u.email,
    u.full_name,
    p.cadence,
    w.pending_count,
    w.critical_count
  FROM public.notification_preferences p
  JOIN public.users u ON u.id = p.user_id
  JOIN waiting w ON w.org_id = p.org_id
  WHERE p.cadence <> 'off'
    -- Somebody who has left the firm keeps neither the preference nor the mail.
    AND EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.user_id = p.user_id AND m.org_id = p.org_id
    )
    AND (
      -- A critical instrument does not wait for the morning, and is judged
      -- against the newest critical draft rather than the newest of any kind.
      (p.critical_immediately AND w.newest_critical IS NOT NULL
        AND (p.last_notified_at IS NULL OR p.last_notified_at < w.newest_critical))

      OR (p.cadence = 'immediate'
        AND (p.last_notified_at IS NULL OR p.last_notified_at < w.newest))

      OR (p.cadence = 'daily'
        AND EXTRACT(hour FROM p_now AT TIME ZONE 'Europe/Istanbul')::int = p.daily_hour_local
        -- Once per local day, however many times the hourly job runs in the hour.
        AND (
          p.last_notified_at IS NULL
          OR (p.last_notified_at AT TIME ZONE 'Europe/Istanbul')::date
             < (p_now AT TIME ZONE 'Europe/Istanbul')::date
        ))
    );
$$;

COMMENT ON FUNCTION app.due_notifications(timestamptz) IS
  'Members with drafts waiting who are due a message. Each rule compares against the newest draft it is about: the critical rule against the newest critical one, so a routine notification cannot swallow an urgent instrument that arrives after it.';

GRANT EXECUTE ON FUNCTION app.due_notifications(timestamptz) TO mr_app;
