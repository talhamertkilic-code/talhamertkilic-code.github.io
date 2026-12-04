-- Solo writes to its clients too; Büro holds two hundred.
--
-- A product decision (2026-10-05): Solo had no client list at all and read as
-- thin next to Büro. It now sends to up to fifty clients from the firm's own
-- mailbox; Büro's ceiling goes from fifty to two hundred. What still separates
-- them is the team: Solo stays one seat (20260915100000), Büro keeps six.
--
--   solo     client_delivery.enabled  false -> true,   recipients.max  0 -> 50
--   buro     recipients.max                            50 -> 200
--
-- The one entitlement is still one key (CLAUDE.md, Paketler): turning it on for
-- Solo opens the client list, targeting and the delivery queue together,
-- because `app.org_has_entitlement` is what all three ask. Nothing in the
-- application decides it.
--
-- Three things follow, and each is here rather than left for later:
--
--   1. A firm frozen for having no client delivery is not frozen any more. The
--      freeze stamp is written by a trigger on `subscriptions`, which this
--      migration does not touch - so a Solo firm stamped at sign-up would keep
--      its stamp, and the retention sweep (`client_delivery_frozen_at` older
--      than 180 days) would one day erase the clients it is now allowed to add.
--
--   2. The mailbox trigger's refusal named Büro as the package with delivery.
--      Every package has it now; what is refused is a firm without a live
--      subscription, and the sentence says that instead.
--
--   3. Moving a running trial to a smaller package checks that the firm fits.
--      It never did: a Büro trial with three colleagues could move to one-seat
--      Solo, and now a Büro trial with 120 clients could move to fifty. The
--      limits refuse the next insert, but a firm sitting above its own package
--      is a state nobody chose and nothing reports. Refused at the door, with
--      the number to get under. Both functions are rebuilt from the catalog
--      (pg_get_functiondef), not from the migrations that introduced them.

UPDATE public.plan_entitlements pe
   SET value = '{"kind": "boolean", "value": true}'::jsonb
  FROM public.plans p
 WHERE p.id = pe.plan_id AND p.key = 'solo' AND pe.key = 'client_delivery.enabled';

UPDATE public.plan_entitlements pe
   SET value = '{"kind": "numeric", "value": 50}'::jsonb
  FROM public.plans p
 WHERE p.id = pe.plan_id AND p.key = 'solo' AND pe.key = 'recipients.max';

UPDATE public.plan_entitlements pe
   SET value = '{"kind": "numeric", "value": 200}'::jsonb
  FROM public.plans p
 WHERE p.id = pe.plan_id AND p.key = 'buro' AND pe.key = 'recipients.max';

-- 1. Unfreeze every firm the entitlement now covers.
UPDATE public.organizations o
   SET client_delivery_frozen_at = NULL
 WHERE o.client_delivery_frozen_at IS NOT NULL
   AND app.org_has_entitlement(o.id, 'client_delivery.enabled');

-- 2. The mailbox refusal, said for the only firm that still meets it.
CREATE OR REPLACE FUNCTION app.assert_mailbox_in_package()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT app.org_has_entitlement(NEW.org_id, 'client_delivery.enabled') THEN
    RAISE EXCEPTION
      'Müvekkile gönderim şu an açık değil: aboneliğiniz ya da deneme süreniz sona ermiş olabilir. Paketinizi yenilediğinizde posta kutusunu bağlayabilirsiniz.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

-- 3. A trial moves only to a package that can hold the firm as it is.
CREATE OR REPLACE FUNCTION app.choose_trial_plan(p_user_id uuid, p_plan_key text)
RETURNS TABLE (plan_key text, trial_ends_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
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
$$;

-- 4. The texts that named Büro as the package with clients.
--
-- The processing agreement said "Büro paketinde" and ended with "Solo'ya geçiş";
-- both are untrue now, so its text and label move. The notice and the terms
-- changed today as well, and already carry today's label (20261005110000) - no
-- firm accepted them under it; the API reads the texts at start-up and must be
-- restarted with this migration.
UPDATE public.app_settings
   SET value = '2026-10-05'
 WHERE key = 'legal_version.veri_isleme_sozlesmesi';
