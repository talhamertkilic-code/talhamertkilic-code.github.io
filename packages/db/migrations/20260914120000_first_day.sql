-- A firm's first day: signing up works on the connection production uses, and
-- the inbox is not empty.
--
-- 1. The front door, on the RLS-bound connection (found 2026-09-14).
--    POST /baslangic and GET /ben run on the API's connection, which in
--    production is mr_app - assertRlsIsEnforced refuses to start otherwise.
--    Measured as mr_app: signing up failed with "permission denied for table
--    users", and the /ben query returned no rows for a real member, because
--    memberships and organizations are visible only inside a tenant context
--    that does not exist before the caller's firm is known. Both worked in
--    development, where the app connection falls back to the owner. They now go
--    through SECURITY DEFINER functions, the pattern resolve_membership and
--    accept_invitation already follow: the API passes only what the verified
--    token says, and the function decides everything else.
--
-- 2. The last thirty days (asked for 2026-09-14: "boş ilk gün"). A firm that
--    signs up on a Tuesday sees nothing until the next publication - a product
--    judged on its first morning, showing an empty inbox. Documents and their
--    summaries are global and already paid for, so a new firm is given drafts
--    of the last thirty days' documents from the sources it follows, at no model
--    cost. They are marked `origin = 'backfill'`: shown in the inbox, but not
--    counted in the "N summaries await you" email, which would otherwise open a
--    firm's relationship with us by announcing sixty overdue items.
--
-- 3. Clients added later reach the drafts already open. Fan-out ran once, when
--    a draft was created; a client added afterwards was suggested for nothing
--    already waiting - so a firm that signed up, received its thirty days and
--    then imported its clients saw every draft addressed to nobody. A change to
--    the client list now queues a re-targeting of the firm's open drafts.

--------------------------------------------------------------------------------
-- 0. When a firm received its thirty days (read by the functions below)
--------------------------------------------------------------------------------

ALTER TABLE organizations ADD COLUMN backfilled_at timestamptz;

-- Firms that exist now were not empty on their first day; there are none at the
-- time of writing, and the line keeps a restore from backfilling them later.
UPDATE organizations SET backfilled_at = created_at WHERE backfilled_at IS NULL;

--------------------------------------------------------------------------------
-- 1. Signing up
--------------------------------------------------------------------------------

CREATE FUNCTION app.sign_up(p_auth_subject text, p_email text, p_mailbox_key text)
RETURNS TABLE (
  user_id        uuid,
  org_id         uuid,
  org_slug       text,
  role           public.membership_role,
  plan_key       text,
  trial_granted  boolean,
  trial_ends_at  timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_user  uuid;
  v_org   uuid;
  v_slug  text;
  v_role  public.membership_role;
  v_plan  text;
  v_trial boolean := false;
  v_ends  timestamptz;
BEGIN
  IF coalesce(length(p_auth_subject), 0) = 0 OR p_email IS NULL OR position('@' in p_email) = 0 THEN
    RAISE EXCEPTION 'sign_up needs the subject and address of a verified identity'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- Upserted on the subject: the provider promises it is stable, the address is not.
  INSERT INTO public.users (auth_subject, email)
  VALUES (p_auth_subject, p_email)
  ON CONFLICT (auth_subject) DO UPDATE SET email = excluded.email, updated_at = now()
  RETURNING id INTO v_user;

  -- A double-submitted form, not a second firm.
  SELECT m.org_id, o.slug, m.role, p.key
    INTO v_org, v_slug, v_role, v_plan
    FROM public.memberships m
    JOIN public.organizations o ON o.id = m.org_id
    LEFT JOIN public.subscriptions s ON s.org_id = m.org_id
    LEFT JOIN public.plans p ON p.id = s.plan_id
   WHERE m.user_id = v_user
   ORDER BY m.created_at
   LIMIT 1;

  IF FOUND THEN
    SELECT s.current_period_end INTO v_ends
      FROM public.subscriptions s
     WHERE s.org_id = v_org AND s.status = 'trialing';
    RETURN QUERY SELECT v_user, v_org, v_slug, v_role, coalesce(v_plan, 'solo'),
                        (v_ends IS NOT NULL AND v_ends > now()), v_ends;
    RETURN;
  END IF;

  -- A random DNS label: 'b' and ten hex characters, forty random bits from a v4
  -- uuid. It is also the sending subdomain, so it says nothing about the firm.
  LOOP
    v_slug := 'b' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.slug = v_slug);
  END LOOP;

  INSERT INTO public.organizations (slug) VALUES (v_slug) RETURNING id INTO v_org;

  INSERT INTO public.memberships (org_id, user_id, role) VALUES (v_org, v_user, 'owner');

  -- One trial per mailbox, claimed on the normalised form the application
  -- computed; an address that could not be normalised gets none.
  IF p_mailbox_key IS NOT NULL THEN
    v_trial := coalesce(app.claim_trial(p_mailbox_key, v_org), false);
  END IF;

  INSERT INTO public.subscriptions (org_id, plan_id, status, current_period_start, current_period_end)
  SELECT v_org, p.id,
         (CASE WHEN v_trial THEN 'trialing' ELSE 'expired' END)::public.subscription_status,
         now(),
         -- Five days: TRIAL_DAYS in packages/db/src/onboarding.ts says the same.
         CASE WHEN v_trial THEN now() + make_interval(days => 5) ELSE now() END
    FROM public.plans p WHERE p.key = 'solo'
  RETURNING current_period_end INTO v_ends;

  -- Every working source, on by default.
  INSERT INTO public.org_sources (org_id, source_id)
  SELECT v_org, s.id FROM public.sources s WHERE s.status = 'active'
  ON CONFLICT (org_id, source_id) DO NOTHING;

  -- The last thirty days, straight away rather than at the next sweep. Ids
  -- only (red line #9); the job reads which firms are waiting from the table.
  PERFORM app.enqueue_once('notify', jsonb_build_object('job', 'backfill-new-firms'));

  RETURN QUERY SELECT v_user, v_org, v_slug, 'owner'::public.membership_role, 'solo'::text,
                      v_trial, CASE WHEN v_trial THEN v_ends ELSE NULL END;
END;
$$;

REVOKE ALL ON FUNCTION app.sign_up(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sign_up(text, text, text) TO mr_app;

--------------------------------------------------------------------------------
-- 2. Who is asking, before a tenant context exists
--------------------------------------------------------------------------------

CREATE FUNCTION app.current_context(p_auth_subject text)
RETURNS TABLE (
  user_id              uuid,
  email                text,
  org_id               uuid,
  org_slug             text,
  role                 public.membership_role,
  plan_key             text,
  plan_name_tr         text,
  pricing_mode         text,
  subscription_status  text,
  client_delivery      boolean,
  dpa_accepted_at      timestamptz,
  active_sources       integer,
  available_sources    integer,
  seat_limit           integer,
  seats_used           integer,
  backfilled_at        timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    u.id, u.email,
    o.id, o.slug,
    m.role,
    p.key, p.name_tr, p.pricing_mode::text,
    s.status::text,
    app.org_has_entitlement(o.id, 'client_delivery.enabled'),
    o.dpa_accepted_at,
    (SELECT count(*)::integer FROM public.org_sources os
       JOIN public.sources src ON src.id = os.source_id
      WHERE os.org_id = o.id AND os.is_enabled AND src.status = 'active'),
    (SELECT count(*)::integer FROM public.sources WHERE status = 'active'),
    app.seat_limit(o.id),
    app.seats_in_use(o.id),
    o.backfilled_at
  FROM public.users u
  JOIN public.memberships m ON m.user_id = u.id
  JOIN public.organizations o ON o.id = m.org_id
  LEFT JOIN public.subscriptions s ON s.org_id = o.id
  LEFT JOIN public.plans p ON p.id = s.plan_id
  WHERE u.auth_subject = p_auth_subject
  -- The earliest membership, as resolve_membership chooses: the firm /ben
  -- describes has to be the firm every other request lands in.
  ORDER BY m.created_at
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION app.current_context(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.current_context(text) TO mr_app;

--------------------------------------------------------------------------------
-- 3. The last thirty days
--------------------------------------------------------------------------------

ALTER TABLE drafts
  ADD COLUMN origin text NOT NULL DEFAULT 'live',
  ADD CONSTRAINT drafts_origin_valid CHECK (origin IN ('live', 'backfill'));

CREATE INDEX organizations_awaiting_backfill_idx ON organizations (created_at) WHERE backfilled_at IS NULL;

-- The "waiting for you" email counts what arrived while the firm was a
-- customer. The thirty days before are shown, not announced.
CREATE OR REPLACE FUNCTION app.due_notifications(p_now timestamptz DEFAULT now())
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
      AND d.origin = 'live'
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

-- The safety net for the enqueue in app.sign_up: a firm still waiting after
-- that - a lost message, a worker that was down - is picked up here.
SELECT cron.schedule(
  'backfill-new-firms', '*/10 * * * *',
  $cron$ SELECT app.enqueue_once('notify', jsonb_build_object('job', 'backfill-new-firms')); $cron$
);

--------------------------------------------------------------------------------
-- 4. Re-targeting open drafts when the client list changes
--------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.enqueue_from_app(p_queue text, p_payload jsonb)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org     uuid := app.current_org_id();
  v_summary uuid;
BEGIN
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'enqueue_from_app needs a tenant context (see withTenant).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_queue = 'deliver' AND p_payload ? 'bundleForOrgId' THEN
    IF (p_payload->>'bundleForOrgId') IS DISTINCT FROM v_org::text THEN
      RAISE EXCEPTION 'A firm may only start its own delivery run.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN app.enqueue('deliver', jsonb_build_object(
      'bundleForOrgId', v_org::text,
      'immediate', coalesce((p_payload->>'immediate')::boolean, false)
    ));
  END IF;

  IF p_queue = 'summarise' AND p_payload->>'job' = 'translate' THEN
    v_summary := (p_payload->>'summaryId')::uuid;
    IF NOT EXISTS (
      SELECT 1 FROM public.drafts d WHERE d.org_id = v_org AND d.summary_id = v_summary
    ) THEN
      RAISE EXCEPTION 'A firm may only ask for the translation of a summary it has a draft of.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN app.enqueue_once('summarise', jsonb_build_object(
      'job', 'translate',
      'summaryId', v_summary::text,
      'retry', coalesce((p_payload->>'retry')::boolean, false)
    ));
  END IF;

  -- Once per burst: a firm toggling ten clients' segments queues one pass.
  IF p_queue = 'fanout' AND p_payload ? 'retargetOrgId' THEN
    IF (p_payload->>'retargetOrgId') IS DISTINCT FROM v_org::text THEN
      RAISE EXCEPTION 'A firm may only re-target its own drafts.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN app.enqueue_once('fanout', jsonb_build_object('retargetOrgId', v_org::text));
  END IF;

  RAISE EXCEPTION 'The application may not queue this job: %', p_queue
    USING ERRCODE = 'insufficient_privilege';
END;
$$;
