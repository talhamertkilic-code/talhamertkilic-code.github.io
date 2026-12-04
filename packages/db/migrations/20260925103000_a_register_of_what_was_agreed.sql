-- One register for every text a person or a firm agreed to.
--
-- Three obligations meet in this table and none of them was fully answered.
--
--   The KVKK notice. Article 10 requires the data subject to be informed, and
--   accountability (article 12) requires us to be able to show that they were.
--   Until now the notice was a link in the footer of the sign-in page, which
--   evidences nothing: "it was on the website" is not a record of who read it.
--
--   The terms of use. Accepted, per the sign-up page, "by continuing" - a
--   sentence next to a button. Defensible and thin.
--
--   The data processing agreement. This one was recorded, as a timestamp on
--   `organizations`, and a timestamp cannot say *which text* was accepted. The
--   day the DPA is revised, every firm's `dpa_accepted_at` silently starts
--   claiming they accepted a document they have never seen.
--
-- So: a row per acceptance, carrying the document, its version, where it lives
-- and the SHA-256 of the exact text that was shown. That last field is the one
-- that makes this evidence rather than a log - in two years, asked which text a
-- firm agreed to, we can produce it and prove it has not changed since.
--
-- The firm-wide timestamp stays where it is. `app.assert_dpa_accepted` gates
-- every recipient insert on it and that gate is load-bearing; this register sits
-- beside it and is written in the same transaction, so the two cannot disagree.

--------------------------------------------------------------------------------
-- 1. Which version is current
--------------------------------------------------------------------------------
-- In `app_settings` rather than in the code, so revising a document is a row and
-- not a deploy, and so the API and the worker cannot hold different opinions
-- about what everybody is supposed to have accepted.

INSERT INTO app_settings (key, value) VALUES
  ('legal_version.kvkk_aydinlatma',       '2026-09-25'),
  ('legal_version.kullanim_kosullari',    '2026-09-25'),
  ('legal_version.veri_isleme_sozlesmesi','2026-09-25')
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION app.legal_version(p_document public.legal_document)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT value FROM public.app_settings WHERE key = 'legal_version.' || p_document::text;
$$;

REVOKE ALL ON FUNCTION app.legal_version(public.legal_document) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.legal_version(public.legal_document) TO mr_app;

--------------------------------------------------------------------------------
-- 2. The register
--------------------------------------------------------------------------------

CREATE TABLE legal_acceptances (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,

  -- RESTRICT, not CASCADE. A user row is never deleted in this system - closing
  -- an account pseudonymises it (app.erase_user) precisely so the records that
  -- point at it survive - and this is one of the records that has to.
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,

  document     public.legal_document NOT NULL,
  version      text NOT NULL,
  document_url text NOT NULL,
  -- The fingerprint of the text as it was shown. Without it, "version 2026-09-25"
  -- is a label somebody can edit the meaning of afterwards.
  document_sha256 text NOT NULL,

  accepted_at  timestamptz NOT NULL DEFAULT now(),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),

  -- Accepting the same version twice is the same fact, not a second one. A
  -- double-submitted dialog must not produce two rows saying different times.
  CONSTRAINT legal_acceptances_once UNIQUE (org_id, user_id, document, version),
  CONSTRAINT legal_acceptances_sha_shape CHECK (document_sha256 ~ '^[0-9a-f]{64}$')
);

COMMENT ON TABLE legal_acceptances IS
  'Kabul edilen hukuki metinlerin kütüğü: hangi metin, hangi sürüm, kim, ne zaman ve metnin SHA-256 özeti. KVKK hesap verebilirlik kanıtıdır.';
COMMENT ON COLUMN legal_acceptances.document_sha256 IS
  'Kabul anında gösterilen metnin özeti. Sürüm etiketi sonradan değiştirilebilir, bu değiştirilemez.';

CREATE INDEX legal_acceptances_org_idx ON legal_acceptances (org_id, document, accepted_at DESC);
CREATE INDEX legal_acceptances_user_idx ON legal_acceptances (user_id, document);

ALTER TABLE legal_acceptances ENABLE ROW LEVEL SECURITY;
ALTER TABLE legal_acceptances FORCE ROW LEVEL SECURITY;
REVOKE ALL ON legal_acceptances FROM PUBLIC;

CREATE POLICY org_isolation ON legal_acceptances
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

-- Read only. Writing goes through the function below, for the same reason
-- `subscriptions` and `suppression_list` are not writable by mr_app: this is
-- evidence about what somebody agreed to, and a route that can insert it is a
-- route that can be talked into inserting it.
GRANT SELECT ON legal_acceptances TO mr_app;

CREATE TRIGGER legal_acceptances_touch_updated_at
  BEFORE UPDATE ON legal_acceptances
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

--------------------------------------------------------------------------------
-- 3. Accepting
--------------------------------------------------------------------------------
-- One door for all three documents. The DPA carries an extra rule - the owner
-- alone, and only in their own name - because accepting it binds the firm to
-- being the controller of other people's personal data. The other two are
-- personal acknowledgements and every member makes their own.

CREATE OR REPLACE FUNCTION app.accept_legal_document(
  p_document        public.legal_document,
  p_version         text,
  p_document_url    text,
  p_document_sha256 text
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org     uuid := app.current_org_id();
  v_user    uuid := app.current_user_id();
  v_current text := app.legal_version(p_document);
  v_at      timestamptz;
BEGIN
  IF v_org IS NULL OR v_user IS NULL THEN
    RAISE EXCEPTION 'accept_legal_document needs a tenant and an actor (see withTenant).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.memberships m WHERE m.org_id = v_org AND m.user_id = v_user
  ) THEN
    RAISE EXCEPTION 'Bu kişi bu büronun üyesi değil.' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Accepting a version that is not the one on offer would produce a record
  -- that satisfies no obligation: the register would say they agreed to
  -- something, and the gate would still be closed. Refused rather than stored.
  IF p_version IS DISTINCT FROM v_current THEN
    RAISE EXCEPTION 'Bu metnin güncel sürümü % (gönderilen: %).', v_current, p_version
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF p_document_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'accept_legal_document needs the sha256 of the text that was shown'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF p_document = 'veri_isleme_sozlesmesi' AND NOT EXISTS (
    SELECT 1 FROM public.memberships m
     WHERE m.org_id = v_org AND m.user_id = v_user AND m.role = 'owner'
  ) THEN
    RAISE EXCEPTION 'Veri İşleyen Sözleşmesini yalnızca büro sahibi kabul edebilir.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  INSERT INTO public.legal_acceptances
    (org_id, user_id, document, version, document_url, document_sha256)
  VALUES (v_org, v_user, p_document, p_version, p_document_url, p_document_sha256)
  ON CONFLICT (org_id, user_id, document, version) DO UPDATE
    SET updated_at = now()
  RETURNING accepted_at INTO v_at;

  -- The DPA also opens the gate on client data. Same transaction, so the
  -- register and the gate cannot end up saying different things.
  IF p_document = 'veri_isleme_sozlesmesi' THEN
    UPDATE public.organizations
       SET dpa_accepted_at = COALESCE(dpa_accepted_at, v_at),
           dpa_accepted_by_user_id = COALESCE(dpa_accepted_by_user_id, v_user),
           updated_at = now()
     WHERE id = v_org;

    INSERT INTO public.audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
    VALUES (v_org, v_user, 'org.dpa_accepted', 'organizations', v_org,
            jsonb_build_object('acceptedAt', v_at, 'version', p_version));
  END IF;

  INSERT INTO public.audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
  VALUES (v_org, v_user, 'legal.accepted', 'legal_acceptances', NULL,
          jsonb_build_object('document', p_document::text, 'version', p_version,
                             'sha256', p_document_sha256));

  RETURN v_at;
END;
$$;

COMMENT ON FUNCTION app.accept_legal_document(public.legal_document, text, text, text) IS
  'Hukuki metin kabulünü kütüğe yazar. Veri İşleyen Sözleşmesi aynı işlemde organizations.dpa_accepted_at alanını da açar.';

REVOKE ALL ON FUNCTION app.accept_legal_document(public.legal_document, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.accept_legal_document(public.legal_document, text, text, text) TO mr_app;

-- The old door. Its whole body is now the `veri_isleme_sozlesmesi` branch above,
-- and leaving it would be a second way to open the gate that writes no register
-- entry - which is exactly the kind of drift this migration exists to end.
DROP FUNCTION IF EXISTS app.accept_dpa(uuid, uuid);

--------------------------------------------------------------------------------
-- 4. What is still outstanding
--------------------------------------------------------------------------------
-- Asked on every authenticated request, so the panel can put the dialog up
-- before anything else happens and the API can refuse the rest. Returned as an
-- array rather than a boolean because "which one" decides which text to show.
--
-- The DPA is deliberately not in here. It gates client data, not the panel: a
-- Solo firm never needs it, and a firm on Büro is asked for it at the moment it
-- first adds a client, where the gate already is.

CREATE OR REPLACE FUNCTION app.pending_legal_documents(p_user_id uuid, p_org_id uuid)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(array_agg(d.document::text ORDER BY d.document::text), '{}'::text[])
    FROM (VALUES
            ('kvkk_aydinlatma'::public.legal_document),
            ('kullanim_kosullari'::public.legal_document)
         ) AS d(document)
   WHERE NOT EXISTS (
     SELECT 1 FROM public.legal_acceptances a
      WHERE a.org_id = p_org_id
        AND a.user_id = p_user_id
        AND a.document = d.document
        AND a.version = app.legal_version(d.document)
   );
$$;

COMMENT ON FUNCTION app.pending_legal_documents(uuid, uuid) IS
  'Bu kişinin bu büroda henüz güncel sürümünü kabul etmediği metinler. Boş dizi = panel açılabilir.';

REVOKE ALL ON FUNCTION app.pending_legal_documents(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.pending_legal_documents(uuid, uuid) TO mr_app;

--------------------------------------------------------------------------------
-- 5. Carried on the membership, so no route has to remember to ask
--------------------------------------------------------------------------------
-- The same argument as `subscription_live`: a gate every route has to close by
-- hand is a gate that will be open on the route somebody adds next month. It
-- travels with the caller, one round trip, and `authenticate` closes it once.

DROP FUNCTION IF EXISTS app.resolve_membership(uuid);

CREATE FUNCTION app.resolve_membership(p_user_id uuid)
RETURNS TABLE (
  user_id             uuid,
  org_id              uuid,
  role                public.membership_role,
  username            text,
  plan_key            text,
  subscription_status text,
  period_end          timestamptz,
  subscription_live   boolean,
  pending_legal       text[]
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.id, m.org_id, m.role, u.username,
         coalesce(p.key, 'solo'),
         coalesce(s.status::text, 'expired'),
         s.current_period_end,
         app.subscription_is_live(m.org_id),
         app.pending_legal_documents(u.id, m.org_id)
  FROM public.users u
  JOIN public.memberships m ON m.user_id = u.id
  JOIN public.organizations o ON o.id = m.org_id AND o.closed_at IS NULL
  LEFT JOIN public.subscriptions s ON s.org_id = m.org_id
  LEFT JOIN public.plans p ON p.id = s.plan_id
  WHERE u.id = p_user_id
  ORDER BY m.created_at
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION app.resolve_membership(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_membership(uuid) TO mr_app;

--------------------------------------------------------------------------------
-- 6. And on the panel's first request
--------------------------------------------------------------------------------

DROP FUNCTION IF EXISTS app.current_context(uuid);

CREATE FUNCTION app.current_context(p_user_id uuid)
RETURNS TABLE (
  user_id              uuid,
  username             text,
  org_id               uuid,
  org_slug             text,
  role                 public.membership_role,
  plan_key             text,
  plan_name_tr         text,
  pricing_mode         text,
  subscription_status  text,
  client_delivery      boolean,
  dpa_accepted_at      timestamptz,
  pending_legal        text[],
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
    u.id, u.username,
    o.id, o.slug,
    m.role,
    p.key, p.name_tr, p.pricing_mode::text,
    s.status::text,
    app.org_has_entitlement(o.id, 'client_delivery.enabled'),
    o.dpa_accepted_at,
    app.pending_legal_documents(u.id, o.id),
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
  WHERE u.id = p_user_id
  ORDER BY m.created_at
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION app.current_context(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.current_context(uuid) TO mr_app;
