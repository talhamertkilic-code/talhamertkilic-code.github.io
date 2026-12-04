-- A firm's own look on its client emails, a weekly rhythm for firms that want
-- one - and the evening digest actually running for every firm.
--
-- Asked for 2026-09-14 (item 9 of the evaluation: firm identity, a weekly
-- compilation, publishing on the firm's own website). The website part needs
-- nothing here: the article is built in the browser from the approved text.
--
--   1. The digest job only looked at firms with an `org_delivery_settings` row,
--      and that row was only ever written when a firm set up its own sending
--      domain. A Büro firm that never did - most of them - approved drafts that
--      waited for an evening digest which was never scheduled. Only critical
--      items, which go out on approval, ever left. Nothing failed and nothing
--      alerted: the items simply stayed pending. The job now reads every firm
--      with something pending, with the defaults when there is no row.
--
--   2. `digest_cadence`: every evening (as before), or once a week on a chosen
--      day. Clients of a firm with a busy practice do not want five emails a
--      week; one compilation on Friday reads as a service. Critical items still
--      go out on approval, whatever the rhythm.
--
--   3. `brand_color`: the one piece of a letterhead we hold. A colour is not
--      personal data. The firm's name, address, telephone and signature are
--      (CLAUDE.md red line 6): the message already comes from the firm's own
--      mailbox and carries its name from there, and the letterhead used for
--      website and Word exports stays in the firm's browser.
--
--   4. `signature_tr` goes. Written by no screen and no endpoint since it was
--      added, and a free-text field for exactly the details the product owner
--      decided on 2026-09-13 not to hold: a signature is a name, a title, a
--      telephone number and an address. A column nobody fills today is a column
--      somebody fills tomorrow; the rule is that it does not exist.

--------------------------------------------------------------------------------
-- 1-3. The settings
--------------------------------------------------------------------------------

ALTER TABLE org_delivery_settings
  ADD COLUMN digest_cadence text NOT NULL DEFAULT 'daily',
  -- ISO day of the week, Monday = 1. Friday by default: the week's changes,
  -- read before the next one starts.
  ADD COLUMN digest_weekday integer NOT NULL DEFAULT 5,
  ADD COLUMN brand_color text,
  ADD CONSTRAINT org_delivery_settings_cadence_valid CHECK (digest_cadence IN ('daily', 'weekly')),
  ADD CONSTRAINT org_delivery_settings_weekday_range CHECK (digest_weekday BETWEEN 1 AND 7),
  -- Lower-case hex only, so the value can be put into a style attribute as it is.
  ADD CONSTRAINT org_delivery_settings_brand_color_hex CHECK (brand_color IS NULL OR brand_color ~ '^#[0-9a-f]{6}$');

COMMENT ON COLUMN org_delivery_settings.brand_color IS
  'Client emails: a thin rule and link colour. The only letterhead element held; name, address and signature are not (red line 6).';

--------------------------------------------------------------------------------
-- 4. The signature column
--------------------------------------------------------------------------------

ALTER TABLE org_delivery_settings DROP COLUMN signature_tr;

--------------------------------------------------------------------------------
-- 1 + 2. Which firms get a digest this hour
--------------------------------------------------------------------------------

-- Every firm with something waiting, at its hour, on its day. Defaults stand in
-- for a missing settings row, so no firm depends on having visited a settings
-- page to have its approved work delivered.
CREATE FUNCTION app.due_digest_bundles(p_now timestamptz DEFAULT now())
RETURNS TABLE (org_id uuid)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT o.id
    FROM public.organizations o
    LEFT JOIN public.org_delivery_settings s ON s.org_id = o.id
   WHERE coalesce(s.digest_hour_local, 18) = EXTRACT(hour FROM p_now AT TIME ZONE 'Europe/Istanbul')::int
     AND (coalesce(s.digest_cadence, 'daily') = 'daily'
          OR EXTRACT(isodow FROM p_now AT TIME ZONE 'Europe/Istanbul')::int = coalesce(s.digest_weekday, 5))
     AND EXISTS (
       SELECT 1 FROM public.delivery_items di
        WHERE di.org_id = o.id AND di.status = 'pending'
     );
$$;

REVOKE ALL ON FUNCTION app.due_digest_bundles(timestamptz) FROM PUBLIC;

SELECT cron.unschedule('bundle-digests');

SELECT cron.schedule(
  'bundle-digests', '5 * * * *',
  $cron$
    SELECT app.enqueue('deliver', jsonb_build_object('bundleForOrgId', org_id))
      FROM app.due_digest_bundles(now());
  $cron$
);
