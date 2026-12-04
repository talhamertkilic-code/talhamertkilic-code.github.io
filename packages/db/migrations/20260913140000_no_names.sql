-- No firm names and no person names in our schema.
--
-- Decided 2026-09-13 by the product owner: keep what the service needs and
-- nothing else, because data that is never held cannot be stolen. The client's
-- name already went in 20260911150000; this removes the two names left.
--
-- 1. `organizations.name` - the firm's name, asked at signup. It was used for
--    the display name on client messages, the footer of the lawyer's
--    notification and the operator alert for a Partner inquiry. The first is
--    covered by the firm's own Gmail account, which the message is sent from;
--    the other two read as well without it. `slug` stays - it is the sending
--    subdomain - but is no longer made from the name: a slug built from
--    "Ayşe Yılmaz Hukuk Bürosu" is the name again.
--
-- 2. `users.full_name` - a person's name copied from the Google profile. It
--    decided nothing: every member is identified by the address the product
--    needs anyway, to sign them in and to write to them.
--
-- The functions that read either column are replaced first; then the columns
-- go, so neither can quietly start filling up again.

--------------------------------------------------------------------------------
-- Who is due a notification - without the name column
--------------------------------------------------------------------------------
-- The return type changes, which CREATE OR REPLACE cannot do.

DROP FUNCTION IF EXISTS app.due_notifications(timestamptz);

CREATE FUNCTION app.due_notifications(p_now timestamptz DEFAULT now())
RETURNS TABLE (
  user_id        uuid,
  org_id         uuid,
  email          text,
  cadence        public.notification_cadence,
  pending_count  integer,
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
    p.cadence,
    w.pending_count,
    w.critical_count
  FROM public.notification_preferences p
  JOIN public.users u ON u.id = p.user_id
  JOIN waiting w ON w.org_id = p.org_id
  WHERE p.cadence <> 'off'
    AND EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.user_id = p.user_id AND m.org_id = p.org_id
    )
    AND (
      (p.critical_immediately AND w.newest_critical IS NOT NULL
        AND (p.last_notified_at IS NULL OR p.last_notified_at < w.newest_critical))

      OR (p.cadence = 'immediate'
        AND (p.last_notified_at IS NULL OR p.last_notified_at < w.newest))

      OR (p.cadence = 'daily'
        AND EXTRACT(hour FROM p_now AT TIME ZONE 'Europe/Istanbul')::int = p.daily_hour_local
        AND (
          p.last_notified_at IS NULL
          OR (p.last_notified_at AT TIME ZONE 'Europe/Istanbul')::date
             < (p_now AT TIME ZONE 'Europe/Istanbul')::date
        ))
    );
$$;

COMMENT ON FUNCTION app.due_notifications(timestamptz) IS
  'Members with drafts waiting who are due a message. Each rule compares against the newest draft it is about: the critical rule against the newest critical one, so a routine notification cannot swallow an urgent instrument that arrives after it. Returns addresses, never names - the product keeps none.';

GRANT EXECUTE ON FUNCTION app.due_notifications(timestamptz) TO mr_app;

--------------------------------------------------------------------------------
-- Accepting an invitation - without a name to store
--------------------------------------------------------------------------------
-- The parameter list changes (p_full_name goes), so the old signature is
-- dropped rather than left behind as a second, name-accepting overload.

DROP FUNCTION IF EXISTS app.accept_invitation(text, text, text, text);

CREATE FUNCTION app.accept_invitation(
  p_token_hash   text,
  p_auth_subject text,
  p_email        text
) RETURNS TABLE (org_id uuid, user_id uuid, role public.membership_role)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_invite  record;
  v_user_id uuid;
BEGIN
  SELECT * INTO v_invite
  FROM public.invitations i
  WHERE i.token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'invitation not found' USING ERRCODE = 'no_data_found';
  END IF;

  IF v_invite.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'invitation revoked' USING ERRCODE = 'invalid_authorization_specification';
  END IF;

  IF v_invite.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'invitation already accepted' USING ERRCODE = 'invalid_authorization_specification';
  END IF;

  IF v_invite.expires_at <= now() THEN
    RAISE EXCEPTION 'invitation expired' USING ERRCODE = 'invalid_authorization_specification';
  END IF;

  -- The binding that makes a leaked link worthless.
  IF lower(v_invite.email) <> lower(p_email) THEN
    RAISE EXCEPTION 'invitation is for another address'
      USING ERRCODE = 'invalid_authorization_specification';
  END IF;

  INSERT INTO public.users (auth_subject, email)
  VALUES (p_auth_subject, p_email)
  ON CONFLICT (auth_subject) DO UPDATE
    SET email = excluded.email,
        updated_at = now()
  RETURNING id INTO v_user_id;

  -- Before the membership: the invitation and the membership are the same seat
  -- (20260909210000), and holding both at once refused a full-but-legitimate firm.
  UPDATE public.invitations
     SET accepted_at = now(), accepted_user_id = v_user_id, updated_at = now()
   WHERE id = v_invite.id;

  INSERT INTO public.memberships (org_id, user_id, role)
  VALUES (v_invite.org_id, v_user_id, v_invite.role)
  ON CONFLICT (org_id, user_id) DO NOTHING;

  RETURN QUERY
    SELECT m.org_id, m.user_id, m.role
    FROM public.memberships m
    WHERE m.org_id = v_invite.org_id AND m.user_id = v_user_id;
END;
$$;

REVOKE ALL ON FUNCTION app.accept_invitation(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.accept_invitation(text, text, text) TO mr_app;

--------------------------------------------------------------------------------
-- A Partner inquiry - the alert names the request, not the firm
--------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.raise_partner_inquiry(
  p_org_id         uuid,
  p_user_id        uuid,
  p_message_tr     text,
  p_expected_seats integer,
  p_contact_phone  text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = p_org_id) THEN
    RAISE EXCEPTION 'organization not found' USING ERRCODE = 'no_data_found';
  END IF;

  INSERT INTO public.partner_inquiries
    (org_id, requested_by_user_id, message_tr, expected_seats, contact_phone)
  VALUES (p_org_id, p_user_id, p_message_tr, p_expected_seats, p_contact_phone)
  ON CONFLICT (org_id) WHERE status = 'open' DO UPDATE
    SET message_tr = coalesce(excluded.message_tr, public.partner_inquiries.message_tr),
        expected_seats = coalesce(excluded.expected_seats, public.partner_inquiries.expected_seats),
        contact_phone = coalesce(excluded.contact_phone, public.partner_inquiries.contact_phone),
        updated_at = now()
  RETURNING id INTO v_id;

  -- The seat count and the row, never the caller's address or phone: the alert
  -- is read in an operator view with a different retention rule.
  PERFORM app.raise_alert(
    'partner:inquiry:' || p_org_id::text,
    'p2'::public.alert_severity,
    'Bir büro Partner paketi için görüşme talep etti' ||
      coalesce(' (yaklaşık ' || p_expected_seats::text || ' kullanıcı)', '') ||
      '. Talep kaydı: partner_inquiries ' || v_id::text || '.',
    NULL
  );

  RETURN v_id;
END;
$$;

--------------------------------------------------------------------------------
-- The columns
--------------------------------------------------------------------------------

ALTER TABLE users DROP COLUMN full_name;
ALTER TABLE organizations DROP COLUMN name;
