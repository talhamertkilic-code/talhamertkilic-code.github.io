-- A request speaks only for itself: the last two functions that believed the id
-- they were given.
--
-- An outside review on 2026-10-06 asked the same question 20260919150000 asked
-- of close_account, accept_dpa and erase_recipient, and found two functions that
-- had been written since, or missed:
--
--   choose_trial_plan(<the owner's id>, 'buro')
--       checked that the id it was handed was an owner of the firm - and an
--       assistant can hand it the owner's id. Same shape as close_account on
--       2026-09-19.
--
--   raise_partner_inquiry(<any firm>, <anybody>, ...)
--       checked nothing but that the firm existed. As mr_app, a request could
--       open an inquiry in another firm's name, or overwrite that firm's open
--       one (ON CONFLICT ... DO UPDATE keeps one open row per firm).
--
-- Both confirmed against the catalogue before writing this. The API never did
-- either - its routes require the owner role and pass the token's own ids - but
-- CLAUDE.md is explicit that a permission living in the application is bypassed
-- the day a second path to the table opens.
--
-- The fix is the one 20260919150000 made, for the same reason: from a request,
-- the ids must be the session's own (app.called_by_app()). raise_partner_inquiry
-- also gains the owner check its route always had. Its caller moves from the
-- API's owner connection to mr_app with the actor set (packages/db/src/partner.ts),
-- because a check that reads the session is no check on a connection that is
-- not a request.
--
-- Both bodies are the live definitions (pg_get_functiondef, 2026-10-06) with the
-- guard added; nothing else changes.

CREATE OR REPLACE FUNCTION app.choose_trial_plan(p_user_id uuid, p_plan_key text)
 RETURNS TABLE(plan_key text, trial_ends_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_org          uuid := app.current_org_id();
  v_want         text := lower(coalesce(p_plan_key, ''));
  v_plan         uuid;
  v_ends         timestamptz;
  v_client_limit integer;
  v_seat_limit   integer;
  v_clients      integer;
  v_seats        integer;
BEGIN
  -- Only as yourself. The owner check below asks whether p_user_id is an owner,
  -- and an assistant can name the owner.
  IF app.called_by_app() AND p_user_id IS DISTINCT FROM app.current_user_id() THEN
    RAISE EXCEPTION 'Paketi yalnızca büro sahibi kendi adına değiştirebilir.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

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

  -- The target package's own ceilings, read from its rows rather than from the
  -- firm's current plan. Null is "no ceiling", said on purpose.
  SELECT (pe.value ->> 'value')::integer INTO v_client_limit
    FROM public.plan_entitlements pe
   WHERE pe.plan_id = v_plan AND pe.key = 'recipients.max' AND pe.value ->> 'kind' = 'numeric';
  SELECT (pe.value ->> 'value')::integer INTO v_seat_limit
    FROM public.plan_entitlements pe
   WHERE pe.plan_id = v_plan AND pe.key = 'users.max' AND pe.value ->> 'kind' = 'numeric';

  v_clients := app.recipients_in_use(v_org);
  v_seats := app.seats_in_use(v_org);

  IF v_client_limit IS NOT NULL AND v_clients > v_client_limit THEN
    RAISE EXCEPTION
      'Bu pakete geçmek için müvekkil sayınızın % ya da altında olması gerekir; şu an % müvekkiliniz var. Fazlasını listeden çıkarıp yeniden deneyin.',
      v_client_limit, v_clients
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF v_seat_limit IS NOT NULL AND v_seats > v_seat_limit THEN
    RAISE EXCEPTION
      'Bu paket % kullanıcılıktır; büronuzda bekleyen davetlerle birlikte % kişi var. Önce diğer üyeleri çıkarın ya da davetleri geri alın.',
      v_seat_limit, v_seats
      USING ERRCODE = 'restrict_violation';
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
$function$;

CREATE OR REPLACE FUNCTION app.raise_partner_inquiry(p_org_id uuid, p_user_id uuid, p_message_tr text, p_expected_seats integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_id uuid;
BEGIN
  -- From a request, the firm and the person are the session's own. Without this
  -- any firm's open inquiry could be opened or rewritten by naming its id.
  IF app.called_by_app()
     AND (p_user_id IS DISTINCT FROM app.current_user_id()
          OR p_org_id IS DISTINCT FROM app.current_org_id()) THEN
    RAISE EXCEPTION 'Partner görüşme talebi yalnızca kendi büronuz adına açılabilir.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = p_org_id) THEN
    RAISE EXCEPTION 'organization not found' USING ERRCODE = 'no_data_found';
  END IF;

  -- The owner alone, as the route has always said: it is a request to enter a
  -- commercial conversation on the firm's behalf.
  IF NOT EXISTS (
    SELECT 1 FROM public.memberships m
     WHERE m.org_id = p_org_id AND m.user_id = p_user_id AND m.role = 'owner'
  ) THEN
    RAISE EXCEPTION 'Partner görüşme talebini yalnızca büro sahibi açabilir.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  INSERT INTO public.partner_inquiries
    (org_id, requested_by_user_id, message_tr, expected_seats)
  VALUES (p_org_id, p_user_id, p_message_tr, p_expected_seats)
  ON CONFLICT (org_id) WHERE status = 'open' DO UPDATE
    SET message_tr = coalesce(excluded.message_tr, public.partner_inquiries.message_tr),
        expected_seats = coalesce(excluded.expected_seats, public.partner_inquiries.expected_seats),
        updated_at = now()
  RETURNING id INTO v_id;

  -- The seat count and the row, never the caller's address or message: the
  -- alert is read in an operator view with a different retention rule.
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
$function$;
