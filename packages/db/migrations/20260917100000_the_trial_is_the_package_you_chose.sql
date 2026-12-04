-- The trial is the package you chose, and it ends.
--
-- Two things were wrong at once, and they are the same thing seen from both
-- sides.
--
-- The site sells a five-day trial of Büro: the price table says so, the card
-- links to /kayit?paket=buro, and the sign-up page promises that during the
-- trial "müvekkillerinize gerçekten e-posta gönderebilirsiniz". app.sign_up
-- ignored all of it and opened every firm on Solo, where client delivery is off
-- and the seat ceiling is one. A firm that took us at our word spent its first
-- morning being refused by a database rule.
--
-- And in the other direction: nothing ever ended. No route looked at the
-- subscription, and org_has_entitlement only closed client delivery, so the
-- whole of Solo - every source, all eight styles, the watch list, the calendar,
-- the exports - kept working forever after the trial lapsed. The product was
-- free and nobody had to do anything to keep it that way.
--
-- So: the trial runs on the package the firm picked (Solo or Büro, never
-- Partner - that one is a conversation), it can be switched between those two
-- while it is running without buying a day of extra time, and when it is over
-- the product stops. Nothing is deleted. The firm, its drafts, its watch list
-- and its settings all stay exactly where they were, because the firm that
-- comes back in March and subscribes should find its work waiting, not a fresh
-- empty panel. Only the client list keeps its own KVKK clock, which is what
-- client_delivery_frozen_at has always been for, and subscribing stops it.

--------------------------------------------------------------------------------
-- 1. One answer to "is this firm's subscription live right now?"
--------------------------------------------------------------------------------
-- Every ceiling and every permission asked its own version of this question and
-- they disagreed: org_has_entitlement checked the clock for a trial, seat_limit
-- did not, and org_entitlement_limit checked neither. A question asked three
-- ways is a question that will be answered three ways.

CREATE OR REPLACE FUNCTION app.subscription_is_live(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.subscriptions s
    WHERE s.org_id = p_org_id
      AND (
        -- A trial is live until its last day and not a minute longer. The job
        -- that writes 'expired' tidies the row; it is not what ends the access.
        (s.status = 'trialing'
          AND s.current_period_end IS NOT NULL
          AND s.current_period_end > now())

        -- A paid period runs to its end; a provider that renews moves the date.
        -- A null end is an open-ended arrangement - Partner's, agreed by hand.
        OR (s.status = 'active'
          AND (s.current_period_end IS NULL OR s.current_period_end > now()))

        -- A failed card is a billing problem, not a reason to cut a law firm off
        -- from its clients the same afternoon. But the grace has to be bounded:
        -- an unbounded past_due is a cancellation webhook that never arrives
        -- turning into a subscription that never ends.
        OR (s.status = 'past_due'
          AND s.current_period_end IS NOT NULL
          AND s.current_period_end > now() - interval '14 days')
      )
  );
$$;

COMMENT ON FUNCTION app.subscription_is_live(uuid) IS
  'Bu büronun aboneliği şu anda geçerli mi? Her yetki ve her tavan bu tek soruya bakar; deneme bitimi, ödenmiş dönem sonu ve 14 günlük ödeme gecikmesi payı burada tanımlıdır.';

REVOKE ALL ON FUNCTION app.subscription_is_live(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.subscription_is_live(uuid) TO mr_app;

--------------------------------------------------------------------------------
-- 2. The three gates now ask it
--------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.org_has_entitlement(p_org_id uuid, p_key text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(bool_or((pe.value ->> 'value')::boolean), false)
  FROM public.subscriptions s
  JOIN public.plan_entitlements pe
    ON pe.plan_id = s.plan_id
   AND pe.key = p_key
   AND pe.value ->> 'kind' = 'boolean'
  WHERE s.org_id = p_org_id
    AND app.subscription_is_live(p_org_id);
$$;

CREATE OR REPLACE FUNCTION app.org_entitlement_limit(p_org_id uuid, p_key text)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT min((pe.value ->> 'value')::integer)
  FROM public.subscriptions s
  JOIN public.plan_entitlements pe
    ON pe.plan_id = s.plan_id
   AND pe.key = p_key
   AND pe.value ->> 'kind' = 'numeric'
  WHERE s.org_id = p_org_id
    AND app.subscription_is_live(p_org_id);
$$;

CREATE OR REPLACE FUNCTION app.seat_limit(p_org_id uuid)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit integer;
BEGIN
  -- No live subscription falls back to the Solo ceiling, not to unlimited: the
  -- safe direction. Solo is one seat since 20260915100000.
  IF NOT app.subscription_is_live(p_org_id) THEN
    RETURN 1;
  END IF;

  SELECT app.org_entitlement_limit(p_org_id, 'users.max') INTO v_limit;
  RETURN v_limit;
END;
$$;

--------------------------------------------------------------------------------
-- 3. Signing up on the package the firm picked
--------------------------------------------------------------------------------
-- The parameter is added rather than defaulted into the existing signature: a
-- default would let a caller that forgot to pass it open a Solo firm for
-- somebody who clicked Büro, silently, which is the bug this migration exists
-- to fix.

DROP FUNCTION IF EXISTS app.sign_up(text, text, text);

CREATE FUNCTION app.sign_up(
  p_auth_subject text,
  p_email        text,
  p_mailbox_key  text,
  p_plan_key     text
)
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
  v_want  text := lower(coalesce(p_plan_key, 'solo'));
BEGIN
  IF coalesce(length(p_auth_subject), 0) = 0 OR p_email IS NULL OR position('@' in p_email) = 0 THEN
    RAISE EXCEPTION 'sign_up needs the subject and address of a verified identity'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- Partner is quoted, not bought, so it is not a package a trial can start on.
  -- Refusing loudly rather than falling back to Solo: a caller asking for
  -- something impossible has a bug, and quietly giving it a different firm than
  -- it asked for is how that bug reaches a customer.
  IF v_want NOT IN ('solo', 'buro') THEN
    RAISE EXCEPTION 'A trial may start on solo or buro, not %', v_want
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- Upserted on the subject: the provider promises it is stable, the address is not.
  INSERT INTO public.users (auth_subject, email)
  VALUES (p_auth_subject, p_email)
  ON CONFLICT (auth_subject) DO UPDATE SET email = excluded.email, updated_at = now()
  RETURNING id INTO v_user;

  -- A double-submitted form, not a second firm. Also the way somebody who
  -- lapsed months ago comes back: same identity, same firm, same work waiting.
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

  -- The package the firm picked. Without a trial the row is still written on
  -- that package and still expired: it decides what the panel offers to buy,
  -- and no status but a live one grants anything.
  INSERT INTO public.subscriptions (org_id, plan_id, status, current_period_start, current_period_end)
  SELECT v_org, p.id,
         (CASE WHEN v_trial THEN 'trialing' ELSE 'expired' END)::public.subscription_status,
         now(),
         -- Five days: TRIAL_DAYS in packages/db/src/onboarding.ts says the same.
         CASE WHEN v_trial THEN now() + make_interval(days => 5) ELSE now() END
    FROM public.plans p WHERE p.key = v_want
  RETURNING current_period_end INTO v_ends;

  -- Every working source, on by default.
  INSERT INTO public.org_sources (org_id, source_id)
  SELECT v_org, s.id FROM public.sources s WHERE s.status = 'active'
  ON CONFLICT (org_id, source_id) DO NOTHING;

  -- The last thirty days, straight away rather than at the next sweep. Ids
  -- only (red line #9); the job reads which firms are waiting from the table.
  PERFORM app.enqueue_once('notify', jsonb_build_object('job', 'backfill-new-firms'));

  RETURN QUERY SELECT v_user, v_org, v_slug, 'owner'::public.membership_role, v_want,
                      v_trial, CASE WHEN v_trial THEN v_ends ELSE NULL END;
END;
$$;

COMMENT ON FUNCTION app.sign_up(text, text, text, text) IS
  'Büroyu kurar ve seçilen pakette (solo ya da buro) 5 günlük denemeyi başlatır. Aynı kimlikle ikinci çağrı mevcut büroyu döndürür: dönen kullanıcı işini bulur.';

REVOKE ALL ON FUNCTION app.sign_up(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sign_up(text, text, text, text) TO mr_app;

--------------------------------------------------------------------------------
-- 4. Switching package while the trial runs
--------------------------------------------------------------------------------
-- Picking at the door is not enough: a firm that started on Solo and now wants
-- to see what the client bulletin looks like should be able to, and the panel
-- has always said so ("Deneme süresince paketler arasında ücretsiz geçebilirsiniz").
--
-- What it must not become is a way to buy nothing and get everything. So: only
-- while a trial is actually running, only between the two packages a trial may
-- start on, only by the owner, and - the important one - the end date is never
-- touched. Switching packages does not buy a day.

CREATE OR REPLACE FUNCTION app.choose_trial_plan(p_user_id uuid, p_plan_key text)
RETURNS TABLE (plan_key text, trial_ends_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org  uuid := app.current_org_id();
  v_want text := lower(coalesce(p_plan_key, ''));
  v_plan uuid;
  v_ends timestamptz;
BEGIN
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'choose_trial_plan needs a tenant context (see withTenant).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- The firm's identity is its owner's decision, like connecting the mailbox.
  IF NOT EXISTS (
    SELECT 1 FROM public.memberships m
     WHERE m.org_id = v_org AND m.user_id = p_user_id AND m.role = 'owner'
  ) THEN
    RAISE EXCEPTION 'Only the firm owner may change the package.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF v_want NOT IN ('solo', 'buro') THEN
    RAISE EXCEPTION 'A trial may run on solo or buro, not %', v_want
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT p.id INTO v_plan FROM public.plans p WHERE p.key = v_want;
  IF v_plan IS NULL THEN
    RAISE EXCEPTION 'Unknown package %', v_want USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- Only a running trial, and the clock is read rather than written.
  UPDATE public.subscriptions s
     SET plan_id = v_plan, updated_at = now()
   WHERE s.org_id = v_org
     AND s.status = 'trialing'
     AND s.current_period_end IS NOT NULL
     AND s.current_period_end > now()
  RETURNING s.current_period_end INTO v_ends;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Paket yalnızca deneme süresi içinde değiştirilebilir.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN QUERY SELECT v_want, v_ends;
END;
$$;

COMMENT ON FUNCTION app.choose_trial_plan(uuid, text) IS
  'Deneme süresi içinde solo ile buro arasında geçiş. Süreyi uzatmaz, sahibinden başkası çağıramaz, deneme bittikten sonra çalışmaz.';

REVOKE ALL ON FUNCTION app.choose_trial_plan(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.choose_trial_plan(uuid, text) TO mr_app;

--------------------------------------------------------------------------------
-- 5. The API learns, in one query, whether the firm may still work
--------------------------------------------------------------------------------
-- resolve_membership is already the one call every authenticated request makes.
-- Answering "and is the subscription live?" in the same round trip is what
-- makes the gate cheap enough to be on by default rather than remembered.

DROP FUNCTION IF EXISTS app.resolve_membership(text);

CREATE FUNCTION app.resolve_membership(p_auth_subject text)
RETURNS TABLE (
  user_id             uuid,
  org_id              uuid,
  role                public.membership_role,
  email               text,
  plan_key            text,
  subscription_status text,
  period_end          timestamptz,
  subscription_live   boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.id, m.org_id, m.role, u.email,
         coalesce(p.key, 'solo'),
         coalesce(s.status::text, 'expired'),
         s.current_period_end,
         app.subscription_is_live(m.org_id)
  FROM public.users u
  JOIN public.memberships m ON m.user_id = u.id
  LEFT JOIN public.subscriptions s ON s.org_id = m.org_id
  LEFT JOIN public.plans p ON p.id = s.plan_id
  WHERE u.auth_subject = p_auth_subject
  -- A user in more than one firm gets the earliest membership until the API
  -- takes an explicit org parameter. Deterministic beats arbitrary: silently
  -- varying which firm a request lands in would be the worst possible bug here.
  ORDER BY m.created_at
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION app.resolve_membership(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_membership(text) TO mr_app;
