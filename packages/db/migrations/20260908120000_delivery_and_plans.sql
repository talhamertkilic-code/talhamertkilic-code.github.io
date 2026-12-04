-- Packages, and the tables that turn an approved draft into a client email.
--
-- The organising idea is that permission is a database fact, not an application
-- convention. One entitlement key - client_delivery.enabled - decides whether a
-- firm may keep a client list, have drafts targeted, and send at all; and it is
-- checked by triggers and policies rather than by remembering to call a function
-- in TypeScript. A gate that only exists in application code is open on the day
-- someone adds a second code path.

--------------------------------------------------------------------------------
-- 1. Pricing mode
--------------------------------------------------------------------------------
-- A null price meant two different things - "not decided yet" and "deliberately
-- not published" - and the Partner package is the second.

CREATE TYPE pricing_mode AS ENUM ('unpriced', 'fixed', 'contact');

ALTER TABLE plans
  ADD COLUMN pricing_mode pricing_mode NOT NULL DEFAULT 'unpriced',
  ADD CONSTRAINT plans_fixed_price_is_present
    CHECK (pricing_mode <> 'fixed' OR monthly_price_minor IS NOT NULL);

--------------------------------------------------------------------------------
-- 2. The three packages
--------------------------------------------------------------------------------
-- Prices are still open, so every numeric limit stays null (which the code reads
-- as unlimited) except the two that follow from what a package *is*: Solo is one
-- seat and no client list.
--
-- Solo is not a crippled tier. It carries the whole product - every source, all
-- eight summary styles, the source text, the provenance, editing, approval, the
-- archive. The single thing it does not do is send to a firm's clients, which is
-- also the only part that makes the firm a data controller over somebody else's
-- personal data. The line is drawn where the obligation starts, not where the
-- value does.

INSERT INTO plans (key, name_tr, pricing_mode, monthly_price_minor, currency, is_active) VALUES
  ('solo',    'Solo',    'unpriced', NULL, 'TRY', true),
  ('buro',    'Büro',    'unpriced', NULL, 'TRY', true),
  ('partner', 'Partner', 'contact',  NULL, 'TRY', true)
ON CONFLICT (key) DO NOTHING;

-- auto_send.enabled is deleted rather than carried forward. It implied a package
-- could be bought that skips the lawyer's approval, which CLAUDE.md red line #2
-- forbids outright; a key that may never be true should not exist to be misread.
DELETE FROM plan_entitlements WHERE key = 'auto_send.enabled';

INSERT INTO plan_entitlements (plan_id, key, value)
SELECT p.id, e.key, chosen.value::jsonb
FROM plans p
JOIN (VALUES
  -- key                       solo                                buro                                partner
  ('client_delivery.enabled',  '{"kind":"boolean","value":false}', '{"kind":"boolean","value":true}',  '{"kind":"boolean","value":true}'),
  ('recipients.max',           '{"kind":"numeric","value":0}',     '{"kind":"numeric","value":null}',  '{"kind":"numeric","value":null}'),
  ('emails.daily',             '{"kind":"numeric","value":0}',     '{"kind":"numeric","value":null}',  '{"kind":"numeric","value":null}'),
  ('emails.monthly',           '{"kind":"numeric","value":0}',     '{"kind":"numeric","value":null}',  '{"kind":"numeric","value":null}'),
  ('users.max',                '{"kind":"numeric","value":1}',     '{"kind":"numeric","value":null}',  '{"kind":"numeric","value":null}'),
  -- Every source and every style, on every package.
  ('sources.max',              '{"kind":"numeric","value":null}',  '{"kind":"numeric","value":null}',  '{"kind":"numeric","value":null}'),
  ('summary_styles.allowed',   '{"kind":"set","value":null}',      '{"kind":"set","value":null}',      '{"kind":"set","value":null}'),
  ('notification_channels',    '{"kind":"set","value":null}',      '{"kind":"set","value":null}',      '{"kind":"set","value":null}')
) AS e(key, solo, buro, partner)
  ON true
CROSS JOIN LATERAL (
  SELECT CASE p.key WHEN 'solo' THEN e.solo WHEN 'buro' THEN e.buro ELSE e.partner END AS value
) AS chosen(value)
WHERE p.key IN ('solo', 'buro', 'partner')
ON CONFLICT (plan_id, key) DO UPDATE SET value = excluded.value;

-- The provisional plan was the placeholder that let product work continue while
-- pricing was open. Now that real packages exist, leaving an unlimited plan
-- active is a footgun: anyone created against it would silently get everything.
UPDATE plans SET is_active = false WHERE key = 'provisional';

UPDATE subscriptions s
   SET plan_id = (SELECT id FROM plans WHERE key = 'buro')
 WHERE s.plan_id = (SELECT id FROM plans WHERE key = 'provisional');

--------------------------------------------------------------------------------
-- 3. Entitlement resolution - the single authority
--------------------------------------------------------------------------------
-- Triggers and policies call this. The TypeScript equivalent exists only to
-- decide what to draw on a screen and is never the last word on anything: an
-- authorisation check that lives in application code is bypassed the first time
-- somebody adds a second way to reach the table.
--
-- SECURITY DEFINER because it must answer truthfully regardless of the caller's
-- own row-level security, and because it is called from inside policies where a
-- recursive RLS check on subscriptions would be both wrong and slow.

CREATE OR REPLACE FUNCTION app.org_has_entitlement(p_org_id uuid, p_key text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  -- A failed card is a billing problem, not a reason to cut a law firm off from
  -- its clients the same afternoon, so past_due still grants. Cancelled and
  -- expired do not, and neither does having no subscription at all: both fall
  -- back to Solo, which is the safe direction.
  SELECT COALESCE(bool_or((pe.value ->> 'value')::boolean), false)
  FROM public.subscriptions s
  JOIN public.plan_entitlements pe
    ON pe.plan_id = s.plan_id
   AND pe.key = p_key
   AND pe.value ->> 'kind' = 'boolean'
  WHERE s.org_id = p_org_id
    AND s.status IN ('trialing', 'active', 'past_due');
$$;

COMMENT ON FUNCTION app.org_has_entitlement(uuid, text) IS
  'Does this firm''s plan grant this boolean entitlement? The authority for every permission decision; the TypeScript copy is for display only.';

REVOKE ALL ON FUNCTION app.org_has_entitlement(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.org_has_entitlement(uuid, text) TO mr_app;

--------------------------------------------------------------------------------
-- 4. Losing client delivery: freeze, do not delete
--------------------------------------------------------------------------------

ALTER TABLE organizations
  ADD COLUMN client_delivery_frozen_at timestamptz;

COMMENT ON COLUMN organizations.client_delivery_frozen_at IS
  'When the firm lost client delivery. Starts the retention clock on its client list; the entitlement, not this column, decides access.';

-- Maintained by the database rather than by whoever happens to change a plan.
-- A retention clock that depends on an application remembering to start it is a
-- retention clock that will one day not have started.
CREATE OR REPLACE FUNCTION app.sync_client_delivery_freeze() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  -- NEW is unassigned on DELETE and reading it there is a runtime error, so the
  -- row to look at is chosen from the operation rather than coalesced.
  v_org uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.org_id ELSE NEW.org_id END;
BEGIN
  IF app.org_has_entitlement(v_org, 'client_delivery.enabled') THEN
    UPDATE public.organizations
       SET client_delivery_frozen_at = NULL
     WHERE id = v_org AND client_delivery_frozen_at IS NOT NULL;
  ELSE
    UPDATE public.organizations
       SET client_delivery_frozen_at = now()
     WHERE id = v_org AND client_delivery_frozen_at IS NULL;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER subscriptions_sync_freeze
  AFTER INSERT OR DELETE OR UPDATE OF plan_id, status ON subscriptions
  FOR EACH ROW EXECUTE FUNCTION app.sync_client_delivery_freeze();

--------------------------------------------------------------------------------
-- 5. Approval pins the recipient list
--------------------------------------------------------------------------------
-- Approval covers the list as well as the text (red line #2). Fan-out can run
-- again between the lawyer reading the screen and pressing approve, so what they
-- agreed to has to be recorded rather than re-derived.

ALTER TABLE drafts
  ADD COLUMN approved_recipient_digest text,
  ADD COLUMN approved_recipient_count integer,
  ADD CONSTRAINT drafts_recipient_pin_is_whole
    CHECK ((approved_recipient_digest IS NULL) = (approved_recipient_count IS NULL)),
  ADD CONSTRAINT drafts_recipient_digest_is_sha256
    CHECK (approved_recipient_digest IS NULL OR approved_recipient_digest ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT drafts_recipient_count_non_negative
    CHECK (approved_recipient_count IS NULL OR approved_recipient_count >= 0);

--------------------------------------------------------------------------------
-- 6. Sending accounts
--------------------------------------------------------------------------------

CREATE TYPE email_provider AS ENUM ('gmail', 'microsoft');

CREATE TABLE email_accounts (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                    uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider                  email_provider NOT NULL,
  email_address             text NOT NULL,
  refresh_token_ciphertext  text NOT NULL,
  token_key_version         integer NOT NULL DEFAULT 1,
  scopes_granted            text[] NOT NULL,
  daily_send_limit          integer NOT NULL DEFAULT 400,
  connected_by_user_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  connected_at              timestamptz NOT NULL DEFAULT now(),
  revoked_at                timestamptz,
  last_error_at             timestamptz,
  last_error                text,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT email_accounts_send_limit_sane CHECK (daily_send_limit BETWEEN 1 AND 2000),
  CONSTRAINT email_accounts_has_scopes CHECK (cardinality(scopes_granted) > 0),

  -- Red line #7, enforced by the database rather than by the code that builds the
  -- consent URL. We ask for permission to send and for nothing else: gmail.readonly,
  -- gmail.modify, gmail.compose and https://mail.google.com/ are never requested,
  -- and gmail.compose in particular is a restricted scope that would drag an
  -- annual CASA security audit onto the product. If a grant ever comes back
  -- carrying one of them, the row does not get stored and somebody has to look.
  CONSTRAINT email_accounts_scopes_are_send_only CHECK (
    scopes_granted <@ ARRAY[
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/userinfo.email',
      'https://www.googleapis.com/auth/userinfo.profile',
      'https://graph.microsoft.com/Mail.Send',
      'https://graph.microsoft.com/User.Read',
      'openid', 'email', 'profile', 'offline_access'
    ]::text[]
  )
);

-- One live account per firm; revoked ones stay as history, hence a partial index.
CREATE UNIQUE INDEX email_accounts_one_active_per_org
  ON email_accounts (org_id) WHERE revoked_at IS NULL;
CREATE INDEX email_accounts_org_idx ON email_accounts (org_id, revoked_at);

CREATE TABLE org_delivery_settings (
  org_id             uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  digest_hour_local  integer NOT NULL DEFAULT 18,
  reply_to_address   text,
  signature_tr       text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT org_delivery_settings_digest_hour_range
    CHECK (digest_hour_local BETWEEN 0 AND 23)
);

--------------------------------------------------------------------------------
-- 7. Deliveries and their contents
--------------------------------------------------------------------------------

CREATE TYPE delivery_status AS ENUM
  ('pending', 'sending', 'sent', 'failed', 'bounced', 'cancelled');
CREATE TYPE delivery_item_status AS ENUM
  ('pending', 'bundled', 'sent', 'cancelled');

-- One email actually sent to one client: the ETK evidence row. The burden of
-- proving a commercial electronic message was consented to and sent sits with the
-- firm, and this is what they show. retention_policies already gives it 3 years.
CREATE TABLE deliveries (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id               uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  -- RESTRICT: a client who has been written to cannot be deleted out from under
  -- the record that proves it.
  recipient_id         uuid NOT NULL REFERENCES recipients(id) ON DELETE RESTRICT,
  email_account_id     uuid REFERENCES email_accounts(id) ON DELETE SET NULL,
  subject_tr           text NOT NULL,
  status               delivery_status NOT NULL DEFAULT 'pending',
  digest_date          date NOT NULL,
  is_immediate         boolean NOT NULL DEFAULT false,
  provider_message_id  text,
  queued_at            timestamptz NOT NULL DEFAULT now(),
  sent_at              timestamptz,
  attempt_count        integer NOT NULL DEFAULT 0,
  failure_reason       text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT deliveries_sent_has_timestamp
    CHECK (status <> 'sent' OR sent_at IS NOT NULL),
  CONSTRAINT deliveries_bad_outcome_has_reason
    CHECK (status NOT IN ('failed', 'cancelled', 'bounced') OR failure_reason IS NOT NULL),
  CONSTRAINT deliveries_attempts_non_negative CHECK (attempt_count >= 0)
);

-- One scheduled digest per client per day. A bundler that runs twice - a retry, a
-- second worker - must not send the same client the same digest again, and that
-- is the mistake a client notices immediately. Immediate criticals are exempt.
CREATE UNIQUE INDEX deliveries_one_digest_per_recipient_per_day
  ON deliveries (recipient_id, digest_date) WHERE is_immediate = false;
CREATE INDEX deliveries_org_status_idx ON deliveries (org_id, status, queued_at);
CREATE INDEX deliveries_recipient_idx ON deliveries (recipient_id, sent_at);

CREATE TABLE delivery_items (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id            uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  draft_id          uuid NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
  recipient_id      uuid NOT NULL REFERENCES recipients(id) ON DELETE RESTRICT,
  delivery_id       uuid REFERENCES deliveries(id) ON DELETE SET NULL,
  status            delivery_item_status NOT NULL DEFAULT 'pending',
  is_critical       boolean NOT NULL DEFAULT false,
  cancelled_reason  text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),

  -- Approving the same draft twice must not queue a client two copies of it.
  CONSTRAINT delivery_items_draft_recipient_unique UNIQUE (draft_id, recipient_id),
  CONSTRAINT delivery_items_bundled_has_delivery
    CHECK (status NOT IN ('bundled', 'sent') OR delivery_id IS NOT NULL),
  CONSTRAINT delivery_items_cancelled_has_reason
    CHECK (status <> 'cancelled' OR cancelled_reason IS NOT NULL)
);

CREATE INDEX delivery_items_pending_idx ON delivery_items (org_id, status, is_critical);
CREATE INDEX delivery_items_delivery_idx ON delivery_items (delivery_id);

--------------------------------------------------------------------------------
-- 8. The rule the application must not be trusted with
--------------------------------------------------------------------------------
-- No email without a lawyer's approval (red line #2), and no client email at all
-- without the package that permits it. Both are checked here, on the way in, so
-- that a bug in a future code path cannot send something nobody approved.

CREATE OR REPLACE FUNCTION app.assert_delivery_is_permitted() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_draft record;
  v_recipient_org uuid;
BEGIN
  IF NOT app.org_has_entitlement(NEW.org_id, 'client_delivery.enabled') THEN
    RAISE EXCEPTION
      'This firm''s package does not include client delivery, so nothing may be queued for sending.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT status, approved_by_user_id, approved_at, org_id
    INTO v_draft
    FROM public.drafts
   WHERE id = NEW.draft_id;

  IF NOT FOUND THEN
    -- drafts is under FORCE row-level security, so a worker that did not set a
    -- tenant context sees nothing here. Saying "does not exist" would send
    -- somebody hunting a missing row that is in fact merely invisible.
    RAISE EXCEPTION
      'Delivery item references a draft that is not visible in this transaction. Is the tenant context set (see withTenant)?'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  -- A cross-tenant delivery item would be the worst bug this system could have:
  -- one firm's regulation summary sent to another firm's client.
  IF v_draft.org_id <> NEW.org_id THEN
    RAISE EXCEPTION 'Delivery item and its draft belong to different firms.'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT org_id INTO v_recipient_org FROM public.recipients WHERE id = NEW.recipient_id;
  IF v_recipient_org IS DISTINCT FROM NEW.org_id THEN
    RAISE EXCEPTION 'Delivery item and its recipient belong to different firms.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_draft.status NOT IN ('approved', 'queued', 'sent')
     OR v_draft.approved_by_user_id IS NULL
     OR v_draft.approved_at IS NULL
  THEN
    RAISE EXCEPTION
      'A client email may only be queued for a draft a lawyer has approved (CLAUDE.md red line #2).'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER delivery_items_require_approval
  BEFORE INSERT ON delivery_items
  FOR EACH ROW EXECUTE FUNCTION app.assert_delivery_is_permitted();

-- Deliveries are built from items, but a direct insert would otherwise slip past
-- the check above, so the package gate is repeated on the evidence table itself.
CREATE OR REPLACE FUNCTION app.assert_delivery_row_is_permitted() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_recipient_org uuid;
BEGIN
  IF NOT app.org_has_entitlement(NEW.org_id, 'client_delivery.enabled') THEN
    RAISE EXCEPTION
      'This firm''s package does not include client delivery.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT org_id INTO v_recipient_org FROM public.recipients WHERE id = NEW.recipient_id;
  IF v_recipient_org IS DISTINCT FROM NEW.org_id THEN
    RAISE EXCEPTION 'Delivery and its recipient belong to different firms.'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER deliveries_require_entitlement
  BEFORE INSERT ON deliveries
  FOR EACH ROW EXECUTE FUNCTION app.assert_delivery_row_is_permitted();

--------------------------------------------------------------------------------
-- 9. updated_at
--------------------------------------------------------------------------------

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'email_accounts', 'org_delivery_settings', 'deliveries', 'delivery_items'
  ]
  LOOP
    EXECUTE format(
      'CREATE TRIGGER %I_touch_updated_at BEFORE UPDATE ON %I
         FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at()', t, t);
  END LOOP;
END
$$;

--------------------------------------------------------------------------------
-- 10. Row-level security
--------------------------------------------------------------------------------

ALTER TABLE email_accounts         ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_delivery_settings  ENABLE ROW LEVEL SECURITY;
ALTER TABLE deliveries             ENABLE ROW LEVEL SECURITY;
ALTER TABLE delivery_items         ENABLE ROW LEVEL SECURITY;

ALTER TABLE email_accounts         FORCE ROW LEVEL SECURITY;
ALTER TABLE deliveries             FORCE ROW LEVEL SECURITY;
ALTER TABLE delivery_items         FORCE ROW LEVEL SECURITY;

-- org_delivery_settings is deliberately NOT forced, and the reason is worth
-- writing down because the alternative fails silently.
--
-- FORCE applies policies to the table owner as well, and every policy here keys
-- on app.current_org_id(). The digest scheduler has to ask "which firms have
-- reached their sending hour?" across all tenants at once, so under FORCE it
-- would match nothing, produce no error, and simply never send anything. The row
-- holds an hour, a reply-to address and a signature - no personal data - so the
-- tenant policy below still isolates the application while the scheduler can do
-- its job. Tables that do carry personal data stay forced, and the workers that
-- touch them set a tenant context explicitly.
ALTER TABLE org_delivery_settings  NO FORCE ROW LEVEL SECURITY;

CREATE POLICY org_isolation ON email_accounts
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

CREATE POLICY org_isolation ON org_delivery_settings
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

CREATE POLICY org_isolation ON deliveries
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

CREATE POLICY org_isolation ON delivery_items
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

-- Keeping a client list is itself part of the paid capability, so the package
-- gate sits on the table rather than on the screens that reach it. Restrictive,
-- so it ANDs with tenant isolation instead of widening it.
--
-- Scoped to mr_app deliberately: the retention job runs as the owner and has to
-- be able to delete a frozen firm's list precisely because that firm no longer
-- has the entitlement. A gate that also blocked the cleanup would keep other
-- people's client data alive for exactly the accounts that should lose it.
CREATE POLICY recipients_require_delivery_package ON recipients
  AS RESTRICTIVE
  TO mr_app
  USING (
    org_id = app.current_org_id()
    AND app.org_has_entitlement(app.current_org_id(), 'client_delivery.enabled')
  )
  WITH CHECK (
    org_id = app.current_org_id()
    AND app.org_has_entitlement(app.current_org_id(), 'client_delivery.enabled')
  );

--------------------------------------------------------------------------------
-- 11. Grants
--------------------------------------------------------------------------------

GRANT SELECT, INSERT, UPDATE ON email_accounts, org_delivery_settings TO mr_app;

-- Deliveries are evidence: the application reads them and the worker (owner)
-- writes them. No INSERT, UPDATE or DELETE for mr_app, for the same reason the
-- audit log is append-only - a proof the application can edit is not a proof.
GRANT SELECT ON deliveries TO mr_app;

-- Items may be queued by approval and cancelled by a withdrawal, never deleted:
-- a cancelled row is the record that the firm changed its mind in time.
GRANT SELECT, INSERT, UPDATE ON delivery_items TO mr_app;
