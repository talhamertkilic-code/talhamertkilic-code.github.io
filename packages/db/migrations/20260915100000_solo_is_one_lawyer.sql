-- Solo is one person: the lawyer who signed up.
--
-- Decided by the product owner on 2026-09-15 ("solo da giren hukukçu olması
-- lazım, başkası giremez"). 20260909160000 gave Solo two seats on the reasoning
-- that a serbest avukat works with a secretary. The owner has drawn the line the
-- other way: working as a team - an assistant preparing, a lawyer approving - is
-- what Büro and Partner are for, and Solo is the lawyer on their own.
--
-- The ceiling is enforced where it always was, by the triggers on invitations
-- and memberships, so a Solo firm can no longer issue an invitation at all: the
-- owner already holds the one seat. A firm that has no live subscription falls
-- back to the Solo ceiling, which is now one as well.
--
-- A Solo firm that already has a second member keeps them - the triggers act on
-- inserts, and removing somebody's access is not something a migration should do
-- behind a firm's back. It simply cannot add anyone. There were none on the day.

UPDATE plan_entitlements e
   SET value = jsonb_build_object('kind', 'numeric', 'value', 1),
       updated_at = now()
  FROM plans p
 WHERE p.id = e.plan_id AND p.key = 'solo' AND e.key = 'users.max';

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

  -- No live subscription falls back to the Solo ceiling, not to unlimited: the
  -- safe direction. Solo is one seat since 20260915100000.
  IF NOT v_has_plan THEN
    RETURN 1;
  END IF;

  SELECT app.org_entitlement_limit(p_org_id, 'users.max') INTO v_limit;
  RETURN v_limit;
END;
$$;

-- The refusal says what a one-seat plan means, instead of "limit reached (1)".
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
    IF v_limit = 1 THEN
      RAISE EXCEPTION
        'Solo paketi tek kullanıcılıdır; paketin kullanıcı sınırına ulaşıldı. Ekip için Büro paketine geçebilirsiniz.'
        USING ERRCODE = 'restrict_violation';
    END IF;
    RAISE EXCEPTION
      'Paketinizin kullanıcı sınırına ulaşıldı (% kişi). Bekleyen davetler de bu sayıya dahildir; bir daveti iptal ederek yer açabilir veya paketi yükseltebilirsiniz.',
      v_limit
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END;
$$;
