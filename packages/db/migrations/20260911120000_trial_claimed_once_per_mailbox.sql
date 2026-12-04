-- A trial is claimable once per mailbox, and the claim outlives the account.
--
-- The offer is five days with no card, which is the right offer: asking for a
-- card before a firm has seen a single draft is the commonest reason a good
-- product never gets tried. What pays for that generosity is that the trial
-- cannot be taken twice - and "twice" has to include deleting the account and
-- signing up again, or the rule is decoration.
--
-- That is a real constraint rather than a flag. To refuse a second trial to an
-- address whose account no longer exists, something derived from that address
-- has to survive the deletion. So this keeps a salted hash of the *normalised*
-- mailbox and nothing else: not the address, not a name, nothing that can be
-- read back. Deleting an account removes the person's data and leaves a
-- 64-character string that only answers one question, and only when asked with
-- the address already in hand.
--
-- Normalisation happens in TypeScript (packages/core, trialMailboxKey) because
-- it is a pure function that deserves tests, and folding it wrong is the whole
-- vulnerability: a.h.m.e.t+deneme@gmail.com and ahmet@gmail.com are one inbox.

--------------------------------------------------------------------------------
-- 1. A place for installation secrets that are not environment variables
--------------------------------------------------------------------------------
-- The salt lives in the database rather than in .env on purpose. An env value
-- that is lost or rotated makes every previous claim unmatchable and quietly
-- hands everybody a fresh trial; nobody would notice for months. Here it is
-- backed up with the data it protects.

CREATE TABLE app_settings (
  key        text PRIMARY KEY,
  value      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE app_settings IS
  'Kurulum düzeyi sabitler. Kiracı verisi DEĞİLDİR ve mr_app bu tabloyu göremez.';

ALTER TABLE app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_settings FORCE ROW LEVEL SECURITY;
REVOKE ALL ON app_settings FROM PUBLIC;

INSERT INTO app_settings (key, value)
VALUES ('trial_mailbox_salt', encode(gen_random_bytes(32), 'hex'));

--------------------------------------------------------------------------------
-- 2. The claims
--------------------------------------------------------------------------------
-- org_id is kept so support can answer "when did this address claim, and as
-- whom", and is set null rather than cascading when the firm goes: the row has
-- to outlive the organisation, which is the entire point of it.

CREATE TABLE trial_claims (
  mailbox_hash text PRIMARY KEY,
  claimed_at   timestamptz NOT NULL DEFAULT now(),
  org_id       uuid REFERENCES organizations(id) ON DELETE SET NULL
);

COMMENT ON TABLE trial_claims IS
  'Deneme hakkı kullanılmış posta kutuları. Adres değil, tuzlanmış özet tutulur; hesap silinse de satır kalır — deneme hakkı bir kezdir.';
COMMENT ON COLUMN trial_claims.mailbox_hash IS
  'sha256(normalleştirilmiş adres || tuz). Geri çevrilemez; yalnızca elinde adres olan sorabilir.';

ALTER TABLE trial_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE trial_claims FORCE ROW LEVEL SECURITY;
REVOKE ALL ON trial_claims FROM PUBLIC;

CREATE INDEX trial_claims_org_idx ON trial_claims (org_id) WHERE org_id IS NOT NULL;

--------------------------------------------------------------------------------
-- 3. Claiming
--------------------------------------------------------------------------------
-- One statement, so two signups racing on the same mailbox cannot both win: the
-- primary key decides, and the loser gets false.

CREATE OR REPLACE FUNCTION app.trial_mailbox_hash(p_mailbox_key text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  -- Built-in sha256 rather than pgcrypto's digest(): it is core Postgres, so
  -- this does not depend on an extension being present in the search path of a
  -- function that deliberately has none.
  SELECT encode(
    sha256(convert_to(
      p_mailbox_key || (SELECT value FROM public.app_settings WHERE key = 'trial_mailbox_salt'),
      'utf8'
    )),
    'hex'
  );
$$;

CREATE OR REPLACE FUNCTION app.claim_trial(
  p_mailbox_key text,
  p_org_id      uuid
) RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH claimed AS (
    INSERT INTO public.trial_claims (mailbox_hash, org_id)
    VALUES (app.trial_mailbox_hash(p_mailbox_key), p_org_id)
    ON CONFLICT (mailbox_hash) DO NOTHING
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM claimed);
$$;

COMMENT ON FUNCTION app.claim_trial(text, uuid) IS
  'Deneme hakkını üstlen. true = hak verildi. false = bu posta kutusu denemeyi daha önce kullanmış (hesap silinmiş olsa bile).';

REVOKE ALL ON FUNCTION app.claim_trial(text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.trial_mailbox_hash(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.claim_trial(text, uuid) TO mr_app;

--------------------------------------------------------------------------------
-- 4. A trial that actually ends
--------------------------------------------------------------------------------
-- org_has_entitlement read the status and nothing else, so a row left at
-- 'trialing' granted the full product forever. Signup never set an end date,
-- which means every trial created so far was permanent. Nobody had signed up
-- yet, which is the only reason this is a correction rather than an incident.
--
-- The check goes in the entitlement function rather than in a nightly job
-- because it is then true the second the clock passes it, with nothing to fail.
-- The job below only makes the *status* honest for anyone reading the table.

UPDATE subscriptions
   SET current_period_end = COALESCE(current_period_end, current_period_start + interval '5 days')
 WHERE status = 'trialing';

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
  --
  -- A trial grants only while it is running. Without this a row left at
  -- 'trialing' is a free account for life.
  SELECT COALESCE(bool_or((pe.value ->> 'value')::boolean), false)
  FROM public.subscriptions s
  JOIN public.plan_entitlements pe
    ON pe.plan_id = s.plan_id
   AND pe.key = p_key
   AND pe.value ->> 'kind' = 'boolean'
  WHERE s.org_id = p_org_id
    AND s.status IN ('trialing', 'active', 'past_due')
    AND (s.status <> 'trialing' OR (s.current_period_end IS NOT NULL AND s.current_period_end > now()));
$$;

GRANT EXECUTE ON FUNCTION app.org_has_entitlement(uuid, text) TO mr_app;

-- Hourly, so the table reads the way the product behaves. The entitlement is
-- already correct without this; what it buys is that ops:status and any future
-- admin screen do not show a firm as "trialing" three weeks after it lapsed.
SELECT cron.schedule(
  'expire-lapsed-trials', '25 * * * *',
  $cron$
    UPDATE subscriptions
       SET status = 'expired', updated_at = now()
     WHERE status = 'trialing'
       AND current_period_end IS NOT NULL
       AND current_period_end <= now();
  $cron$
);
