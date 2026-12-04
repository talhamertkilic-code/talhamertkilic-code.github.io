-- The data-processing agreement gate, which the compliance programme has listed
-- as a code control since it was written and which does not exist.
--
-- docs/compliance/kvkk-veri-guvenligi-programi.md §3.5 says plainly:
-- "organizations.dpa_accepted_at boşsa alıcı eklenemez | İmzalı sözleşme + kod
-- kontrolü". The column has been there since the first migration. Nothing reads it.
--
-- It matters more here than a missing feature usually would. KVKK m.12/2 makes
-- the controller and the processor jointly responsible for security measures,
-- and a processor holding a controller's personal data without the written
-- contract the law requires is a finding against both of us - the same document
-- says a penalty can be issued to us directly. A firm can currently upload its
-- entire client list before signing anything.
--
-- Enforced in the database rather than in the application for the same reason
-- every other red line is: an application check is bypassed the day somebody
-- adds a second path to the table.

CREATE OR REPLACE FUNCTION app.assert_dpa_signed() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_signed timestamptz;
BEGIN
  SELECT dpa_accepted_at INTO v_signed
  FROM public.organizations WHERE id = NEW.org_id;

  IF v_signed IS NULL THEN
    RAISE EXCEPTION
      'Veri İşleyen Sözleşmesi (DPA) imzalanmadan müvekkil kaydedilemez. KVKK m.12/2 uyarınca veri sorumlusu ile veri işleyen arasında yazılı sözleşme zorunludur.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN NEW;
END;
$$;

-- INSERT only. An UPDATE has to keep working: a firm whose agreement lapses must
-- still be able to honour an opt-out and answer an erasure request, and blocking
-- those would turn a contract gap into a second, worse violation.
CREATE TRIGGER recipients_require_dpa
  BEFORE INSERT ON recipients
  FOR EACH ROW EXECUTE FUNCTION app.assert_dpa_signed();

--------------------------------------------------------------------------------
-- Recording the signature
--------------------------------------------------------------------------------
-- Who accepted, and when. The audit entry is the evidence; the column is the gate.

CREATE OR REPLACE FUNCTION app.accept_dpa(p_org_id uuid, p_user_id uuid)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_at timestamptz;
BEGIN
  -- The owner alone. Accepting this is signing a contract on the firm's behalf,
  -- which is not something a lawyer or an assistant does incidentally.
  IF NOT EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.org_id = p_org_id AND m.user_id = p_user_id AND m.role = 'owner'
  ) THEN
    RAISE EXCEPTION 'Veri İşleyen Sözleşmesini yalnızca büro sahibi kabul edebilir.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  UPDATE public.organizations
     SET dpa_accepted_at = COALESCE(dpa_accepted_at, now()),
         dpa_accepted_by_user_id = COALESCE(dpa_accepted_by_user_id, p_user_id)
   WHERE id = p_org_id
  RETURNING dpa_accepted_at INTO v_at;

  INSERT INTO public.audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
  VALUES (p_org_id, p_user_id, 'org.dpa_accepted', 'organizations', p_org_id,
          jsonb_build_object('acceptedAt', v_at));

  RETURN v_at;
END;
$$;

REVOKE ALL ON FUNCTION app.accept_dpa(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.accept_dpa(uuid, uuid) TO mr_app;

COMMENT ON FUNCTION app.accept_dpa(uuid, uuid) IS
  'Record the firm accepting the data-processing agreement. Idempotent: the first acceptance is the one that counts, and a later click cannot move the date.';
