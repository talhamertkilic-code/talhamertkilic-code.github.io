-- Who gets told there is something waiting, and how often.
--
-- A notification nobody asked for is spam even when the recipient is a customer,
-- and one that arrives per draft is worse: on a heavy Gazette day that is five
-- emails before lunch, and the reader stops looking at all of them. So this is a
-- per-member preference with a quiet-by-default cadence, and the digest window
-- means one message covers everything waiting.

CREATE TYPE notification_cadence AS ENUM (
  'immediate',  -- one message per pass; only sensible for a firm expecting few
  'daily',      -- the default: one message a day, at a chosen local hour
  'off'
);

CREATE TABLE notification_preferences (
  user_id           uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  org_id            uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,

  cadence           notification_cadence NOT NULL DEFAULT 'daily',
  -- Istanbul local. 8am: before the working day, after the Gazette's morning
  -- window, so the first thing a lawyer reads is already complete.
  daily_hour_local  integer NOT NULL DEFAULT 8,

  -- A critical instrument does not wait for tomorrow morning. Separately
  -- switchable, because a firm that wants quiet still wants to hear about the
  -- one thing that has a deadline attached.
  critical_immediately boolean NOT NULL DEFAULT true,

  -- When we last sent, so a retry, a second worker or a restarted cron cannot
  -- produce a duplicate. The dedupe is here rather than in the worker because
  -- the worker is the thing that might run twice.
  last_notified_at  timestamptz,
  /** Fingerprint of what the last message said, so an unchanged inbox is silent. */
  last_digest_hash  text,

  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT notification_hour_range CHECK (daily_hour_local BETWEEN 0 AND 23)
);

CREATE INDEX notification_preferences_org_idx ON notification_preferences (org_id, cadence);

CREATE TRIGGER notification_preferences_touch_updated_at
  BEFORE UPDATE ON notification_preferences
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

ALTER TABLE notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_preferences FORCE ROW LEVEL SECURITY;

CREATE POLICY org_isolation ON notification_preferences
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

GRANT SELECT, INSERT, UPDATE ON notification_preferences TO mr_app;

--------------------------------------------------------------------------------
-- Who is due a notification right now
--------------------------------------------------------------------------------
-- The decision is here rather than in the worker for the same reason the crawl
-- cadence is: it depends on rows, it has to be the same answer for every worker
-- that asks, and the alternative is each of them deciding separately and two of
-- them deciding yes.

CREATE OR REPLACE FUNCTION app.due_notifications(p_now timestamptz DEFAULT now())
RETURNS TABLE (
  user_id       uuid,
  org_id        uuid,
  email         text,
  full_name     text,
  cadence       notification_cadence,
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
      max(d.created_at) AS newest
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
      -- A critical instrument does not wait for the morning.
      (p.critical_immediately AND w.critical_count > 0
        AND (p.last_notified_at IS NULL OR p.last_notified_at < w.newest))

      OR (p.cadence = 'immediate'
        AND (p.last_notified_at IS NULL OR p.last_notified_at < w.newest))

      OR (p.cadence = 'daily'
        AND EXTRACT(hour FROM p_now AT TIME ZONE 'Europe/Istanbul')::int = p.daily_hour_local
        -- Once per local day, however many times the hourly job runs inside the hour.
        AND (
          p.last_notified_at IS NULL
          OR (p.last_notified_at AT TIME ZONE 'Europe/Istanbul')::date
             < (p_now AT TIME ZONE 'Europe/Istanbul')::date
        ))
    );
$$;

COMMENT ON FUNCTION app.due_notifications(timestamptz) IS
  'Members with drafts waiting who are due a message. The cadence, the daily hour and the last-sent time all live in rows, so two workers asking at the same moment get the same answer.';

GRANT EXECUTE ON FUNCTION app.due_notifications(timestamptz) TO mr_app;

--------------------------------------------------------------------------------
-- Every member of a new firm starts subscribed
--------------------------------------------------------------------------------
-- A product that only tells you about a regulation if you remember to switch on
-- the telling is a product nobody notices has stopped working. Opt-out rather
-- than opt-in, and the message carries the switch.

CREATE OR REPLACE FUNCTION app.default_notification_preference() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.notification_preferences (user_id, org_id)
  VALUES (NEW.user_id, NEW.org_id)
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER memberships_default_notifications
  AFTER INSERT ON memberships
  FOR EACH ROW EXECUTE FUNCTION app.default_notification_preference();

-- Hourly. The daily cadence checks the hour itself, so this is a tick rather
-- than a schedule, and a firm choosing 08:00 or 18:00 needs no cron change.
SELECT cron.schedule(
  'notify-pending-drafts', '15 * * * *',
  $cron$ SELECT app.enqueue('notify', jsonb_build_object('job', 'pending-drafts')); $cron$
);
