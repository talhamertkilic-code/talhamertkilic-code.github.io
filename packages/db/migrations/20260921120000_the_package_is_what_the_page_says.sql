-- The package is what the page says: no more, no less (2026-09-21).
--
-- Every promise on the pricing page was walked to the thing in this database
-- that keeps it. Most hold. Five places did not, in both directions: a firm
-- could get more than it pays for, or less than it was told.

-- 1. A limit function that said "unlimited" when it meant "nothing".
--
--    org_entitlement_limit answered NULL in three situations: the plan's row says
--    null (Partner - unlimited, on purpose), the plan has no row for the key, and
--    the firm has no live subscription at all. Its callers read NULL as the first
--    and nothing else, so a firm whose trial had ended, or whose plan simply
--    lacked a row, had no client ceiling. The API role never got there - the
--    restrictive policy on recipients refuses it first - but the owner connection
--    does not pass through policies, and this function is the authority for both.
--
--    Now the three answers are spelled differently. What is not granted is 0.
CREATE OR REPLACE FUNCTION app.org_entitlement_limit(p_org_id uuid, p_key text)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT CASE
    -- No live subscription: nothing is granted.
    WHEN NOT app.subscription_is_live(p_org_id) THEN 0
    ELSE (
      SELECT CASE
        -- The plan has no row for this key: not granted either.
        WHEN count(*) = 0 THEN 0
        -- The row itself: a number, or null for unlimited, said on purpose.
        ELSE min((pe.value ->> 'value')::integer)
      END
      FROM public.subscriptions s
      JOIN public.plan_entitlements pe
        ON pe.plan_id = s.plan_id
       AND pe.key = p_key
       AND pe.value ->> 'kind' = 'numeric'
      WHERE s.org_id = p_org_id
    )
  END;
$function$;

-- 2. The client ceiling, exact in both directions.
--
--    Too much: the limit was checked on INSERT only, while mr_app may UPDATE every
--    column of recipients. Soft-delete ten clients, add ten, clear deleted_at on
--    the first ten: sixty active clients on a fifty-client package. No route does
--    that today; the rule is here so that no route can.
--
--    Too little: INSERT ... ON CONFLICT fires the INSERT trigger before it finds
--    the conflict. Re-adding a client who is already on the list only updates
--    them, but a firm at 50 of 50 was refused it as though it were a 51st.
--
--    So: a row is measured when it takes a place - a new address, or an existing
--    one coming back from deleted - and at no other time. Opted-out and erased
--    clients hold no place (recipients_in_use, 20260920100000).
CREATE OR REPLACE FUNCTION app.enforce_recipient_limit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_limit integer;
  v_used  integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Already an active client: the upsert will update them, not add them.
    IF EXISTS (
      SELECT 1 FROM public.recipients r
       WHERE r.org_id = NEW.org_id AND r.email = NEW.email
         AND r.deleted_at IS NULL AND r.opted_out_at IS NULL
    ) THEN
      RETURN NEW;
    END IF;
  ELSIF NOT (
    (OLD.deleted_at IS NOT NULL OR OLD.opted_out_at IS NOT NULL)
    AND NEW.deleted_at IS NULL AND NEW.opted_out_at IS NULL
  ) THEN
    -- An UPDATE that does not bring anyone back onto the list.
    RETURN NEW;
  END IF;

  SELECT app.org_entitlement_limit(NEW.org_id, 'recipients.max') INTO v_limit;

  -- Null is only ever said on purpose now: Partner.
  IF v_limit IS NULL THEN
    RETURN NEW;
  END IF;

  -- The row being added is not counted yet (on UPDATE it is still inactive), so
  -- `>=` is the boundary: already at the limit means this one does not fit.
  SELECT app.recipients_in_use(NEW.org_id) INTO v_used;
  IF v_used >= v_limit THEN
    RAISE EXCEPTION
      'Paketinizin müvekkil sınırına ulaşıldı (% müvekkil). Bir müvekkili çıkararak yer açabilir veya paketi yükseltebilirsiniz.',
      v_limit
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER recipients_enforce_limit ON public.recipients;
CREATE TRIGGER recipients_enforce_limit
  BEFORE INSERT OR UPDATE OF deleted_at, opted_out_at ON public.recipients
  FOR EACH ROW EXECUTE FUNCTION app.enforce_recipient_limit();

-- 3. An opt-out is final.
--
--    The page says "çıkana bir daha yazılmaz", and the application keeps it: the
--    re-add upsert refuses an opted-out address. The database did not - mr_app
--    could set opted_out_at back to null. The send gate would still have refused
--    (it checks the opt-out and the suppression list), but a promise printed on
--    the pricing page is not left to the last gate. When a path for a client to
--    subscribe again is built, it will carry its own consent evidence and change
--    this trigger in the same migration.
CREATE FUNCTION app.refuse_reopening_opt_out()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF OLD.opted_out_at IS NOT NULL AND NEW.opted_out_at IS NULL THEN
    RAISE EXCEPTION
      'Abonelikten çıkan müvekkil listeye geri alınamaz; ona bir daha yazılmaz.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION app.refuse_reopening_opt_out() FROM PUBLIC;

CREATE TRIGGER recipients_opt_out_is_final
  BEFORE UPDATE OF opted_out_at ON public.recipients
  FOR EACH ROW EXECUTE FUNCTION app.refuse_reopening_opt_out();

-- 4. Sending from the firm's own mailbox is a Büro feature.
--
--    The page lists it under Büro and Partner; the panel hides the button on
--    Solo. Nothing in the database agreed: a Solo firm could connect Gmail or
--    Microsoft 365 and we would hold a standing gmail.send / Mail.Send grant for a
--    firm that can never send to a client - more than the package, and more data
--    than the purpose needs (red line #6).
--
--    Refused twice: when the flow starts, so the owner hears it before Google or
--    Microsoft asks for consent, and at the INSERT, because that is the rule and
--    the flow is only one way to reach it. Disconnecting and token rotation are
--    UPDATEs and stay open to everybody: less access is always allowed.
CREATE FUNCTION app.assert_mailbox_in_package()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NOT app.org_has_entitlement(NEW.org_id, 'client_delivery.enabled') THEN
    RAISE EXCEPTION
      'Kendi e-posta hesabınızdan müvekkile gönderim Büro paketinde; paketinizde müvekkile gönderim kapalı olduğu için hesap bağlanamaz.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION app.assert_mailbox_in_package() FROM PUBLIC;

CREATE TRIGGER email_accounts_require_delivery_package
  BEFORE INSERT ON public.email_accounts
  FOR EACH ROW EXECUTE FUNCTION app.assert_mailbox_in_package();

CREATE OR REPLACE FUNCTION app.begin_oauth_flow(p_state_hash text, p_org_id uuid, p_user_id uuid, p_provider public.email_provider, p_pkce_verifier text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_id uuid;
BEGIN
  -- The role check is here rather than only in the API. Connecting a mailbox
  -- grants this system the standing ability to send as the firm, and a
  -- permission that lives only in application code is open the day somebody adds
  -- a second route to it.
  IF NOT EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.org_id = p_org_id AND m.user_id = p_user_id AND m.role = 'owner'
  ) THEN
    RAISE EXCEPTION 'Only the firm owner may connect a sending mailbox.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- And only in a package that sends to clients: said before the provider's
  -- consent screen rather than after it (see email_accounts_require_delivery_package).
  IF NOT app.org_has_entitlement(p_org_id, 'client_delivery.enabled') THEN
    RAISE EXCEPTION
      'Kendi e-posta hesabınızdan müvekkile gönderim Büro paketinde; paketinizde müvekkile gönderim kapalı olduğu için hesap bağlanamaz.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Housekeeping on the way past, so an abandoned flow does not accumulate.
  DELETE FROM public.oauth_states WHERE expires_at < now() - interval '1 day';

  INSERT INTO public.oauth_states (state_hash, org_id, user_id, provider, pkce_verifier)
  VALUES (p_state_hash, p_org_id, p_user_id, p_provider, p_pkce_verifier)
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;

-- 5. Only limits that are enforced may be written down.
--
--    Five keys sat in plan_entitlements that nothing ever read - emails.daily,
--    emails.monthly, sources.max, summary_styles.allowed, notification_channels -
--    with usage_counters built to count them and never written. None described a
--    promise: the page gives every source and all eight styles to every package,
--    and sets no e-mail cap. But a knob that turns and moves nothing is the
--    opposite of "the package works exactly as it says": set Büro's daily e-mails
--    to 100 and the page could print it, while the system sent the 101st.
--
--    And the 'provisional' plan, superseded on 2026-09-08 and held by no firm,
--    still carried unlimited seats and unlimited clients - one mistaken UPDATE
--    away from a firm with no ceiling at all.
--
--    The CHECK below is the rule from now on: a limit enters this table in the
--    same migration as the code that enforces it, or not at all.
DELETE FROM public.plans WHERE key = 'provisional';

DELETE FROM public.plan_entitlements
 WHERE key IN ('emails.daily', 'emails.monthly', 'sources.max',
               'summary_styles.allowed', 'notification_channels');

ALTER TABLE public.plan_entitlements
  ADD CONSTRAINT plan_entitlements_key_is_enforced
  CHECK (key IN ('client_delivery.enabled', 'recipients.max', 'users.max'));

DROP TABLE public.usage_counters;
