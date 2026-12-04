-- How many people a firm may put in the product.
--
-- `users.max` was designed from the start and never enforced: Solo carried 1,
-- Büro and Partner carried null, and nothing anywhere read the value. With
-- invitations now working, a thirty-person firm could have bought Solo and put
-- thirty people in it.
--
-- The numbers, and the reasoning behind each:
--
--   Solo    2   The practitioner and one more. In Turkey a serbest avukat almost
--               always works with a secretary, and Solo at a single seat would
--               mean that person cannot open the panel - which makes the tier
--               crippled rather than smaller. The line between Solo and Büro is
--               liability, not usefulness: Büro is where the firm becomes a data
--               controller over its clients' personal data.
--
--   Büro    6   The owner and five colleagues. Deliberately not generous: a firm
--               large enough to need a seventh seat is a firm we should be
--               talking to rather than one that quietly self-serves, and Partner
--               exists to be that conversation. Seats are the guard that makes it
--               happen, since client delivery alone would not - a thirty-lawyer
--               firm and a three-lawyer firm both just want to send.
--
--   Partner NULL  Negotiated, like the price. `pricing_mode = 'contact'` already
--                 says the terms are a conversation; the seat count is part of it,
--                 and so is the service that comes with it.
--
-- NULL means unlimited throughout, matching every other numeric entitlement.

UPDATE plan_entitlements e
SET value = jsonb_build_object('kind', 'numeric', 'value', 2), updated_at = now()
FROM plans p
WHERE p.id = e.plan_id AND p.key = 'solo' AND e.key = 'users.max';

UPDATE plan_entitlements e
SET value = jsonb_build_object('kind', 'numeric', 'value', 6), updated_at = now()
FROM plans p
WHERE p.id = e.plan_id AND p.key = 'buro' AND e.key = 'users.max';

-- Partner stays NULL. Stated rather than left implicit, so the next person to
-- read this file does not wonder whether it was forgotten.
UPDATE plan_entitlements e
SET value = jsonb_build_object('kind', 'numeric', 'value', NULL), updated_at = now()
FROM plans p
WHERE p.id = e.plan_id AND p.key = 'partner' AND e.key = 'users.max';

--------------------------------------------------------------------------------
-- Reading a numeric entitlement
--------------------------------------------------------------------------------
-- `app.org_has_entitlement` answers yes or no and filters on kind = 'boolean',
-- so it cannot express a ceiling. This is its numeric twin, with the same
-- fallback behaviour for the same reasons - a failed card is a billing problem,
-- not a reason to lock a firm out of its own product the same afternoon.
--
-- NULL means no limit. A firm with no subscription at all also lands on NULL
-- here, which would be the unsafe direction - so the caller treats "no plan" as
-- the Solo ceiling. That is handled in app.seat_limit below rather than left to
-- each caller to remember.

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
    AND s.status IN ('trialing', 'active', 'past_due');
$$;

COMMENT ON FUNCTION app.org_entitlement_limit(uuid, text) IS
  'Sayısal yetki tavanı. NULL = sınırsız. Aboneliği olmayan büro da NULL döndürür; bu güvensiz yön olduğu için çağıranlar app.seat_limit gibi sarmalayıcıları kullanır.';

REVOKE ALL ON FUNCTION app.org_entitlement_limit(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.org_entitlement_limit(uuid, text) TO mr_app;

--------------------------------------------------------------------------------
-- The seat ceiling, and what counts against it
--------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.seat_limit(p_org_id uuid)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_has_plan boolean;
  v_limit    integer;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.subscriptions s
    WHERE s.org_id = p_org_id AND s.status IN ('trialing', 'active', 'past_due')
  ) INTO v_has_plan;

  -- No live subscription falls back to the Solo ceiling, not to unlimited. The
  -- boolean twin does the same thing for the same reason: the fallback has to be
  -- the safe direction, and a lapsed firm quietly gaining unlimited seats is the
  -- unsafe one.
  IF NOT v_has_plan THEN
    RETURN 2;
  END IF;

  SELECT app.org_entitlement_limit(p_org_id, 'users.max') INTO v_limit;
  RETURN v_limit;
END;
$$;

REVOKE ALL ON FUNCTION app.seat_limit(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.seat_limit(uuid) TO mr_app;

/*
 * Seats in use.
 *
 * Members plus invitations still outstanding. Counting the pending ones is the
 * honest reading: an owner on a ten-seat plan who could issue fifty links would
 * find out at the eleventh acceptance, and the person who clicked would be the
 * one to see the error - somebody with no way to understand it and nothing to do
 * about it. Revoking a link frees its seat again, which is what makes that
 * button mean something.
 */
CREATE OR REPLACE FUNCTION app.seats_in_use(p_org_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    (SELECT count(*) FROM public.memberships m WHERE m.org_id = p_org_id)::integer
    +
    (SELECT count(*) FROM public.invitations i
      WHERE i.org_id = p_org_id
        AND i.accepted_at IS NULL
        AND i.revoked_at IS NULL
        AND i.expires_at > now())::integer;
$$;

REVOKE ALL ON FUNCTION app.seats_in_use(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.seats_in_use(uuid) TO mr_app;

--------------------------------------------------------------------------------
-- Enforcement
--------------------------------------------------------------------------------
-- On the tables, not in the application. The ceiling has to hold across two
-- paths that both add a person - issuing an invitation and accepting one - and
-- across two owners clicking at the same moment. A check in TypeScript is a
-- read followed by a write with a gap in between, and the gap is where a firm
-- ends up with eleven people on a ten-seat plan.

CREATE OR REPLACE FUNCTION app.enforce_seat_limit() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_limit integer;
  v_used  integer;
BEGIN
  SELECT app.seat_limit(NEW.org_id) INTO v_limit;
  IF v_limit IS NULL THEN
    RETURN NEW;  -- Partner, or any plan with no ceiling.
  END IF;

  SELECT app.seats_in_use(NEW.org_id) INTO v_used;

  -- The row being inserted is not counted yet, so `>=` is the boundary: at the
  -- limit already means this one does not fit.
  IF v_used >= v_limit THEN
    RAISE EXCEPTION
      'Paketinizin kullanıcı sınırına ulaşıldı (% kişi). Bekleyen davetler de bu sayıya dahildir; bir daveti iptal ederek yer açabilir veya paketi yükseltebilirsiniz.',
      v_limit
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER invitations_enforce_seat_limit
  BEFORE INSERT ON invitations
  FOR EACH ROW EXECUTE FUNCTION app.enforce_seat_limit();

-- Also on membership, and not only for tidiness. An invitation issued while a
-- seat was free can be accepted after somebody else has taken it, and the
-- accepting path is SECURITY DEFINER - so this is the only thing standing
-- between a race and a firm over its limit.
CREATE TRIGGER memberships_enforce_seat_limit
  BEFORE INSERT ON memberships
  FOR EACH ROW EXECUTE FUNCTION app.enforce_seat_limit();
