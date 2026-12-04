-- Clicking "stop" erases the person, and the block that outlives them holds no
-- address.
--
-- What happened before was an opt-out: `recipients.opted_out_at` was set, the
-- address went on `suppression_list`, queued mail was cancelled. Correct under
-- ETK and not what the link says. A client who asks to be taken off a law firm's
-- list is asking to be taken off it, and finding their address still on file -
-- twice - is not the answer they were promised.
--
-- Erasing them runs straight into the reason it was not done: the block has to
-- survive. An opt-out that can be undone by deleting the record of it is not an
-- opt-out, and re-importing a spreadsheet next month would start writing to
-- somebody who said stop. `suppression_list` has to keep answering "is this
-- address blocked?" after the address is gone.
--
-- A salted hash answers exactly that question and no other. Membership can be
-- tested by anybody holding the address; the list cannot be read back into a set
-- of addresses. So the recipient row is erased in place - as an erasure request
-- already does - and what remains is a fingerprint that can only say yes or no
-- about an address somebody already has.
--
-- It also closes a gap that was already open. `app.erase_recipient` used to
-- delete the suppression entry along with the person (20260908172000) and
-- stopped when it was rewritten (20260919150000), so since then every fulfilled
-- erasure request has left the address behind on this table. Nobody would have
-- found that by reading the erasure function; it is one table away.

--------------------------------------------------------------------------------
-- 1. The fingerprint
--------------------------------------------------------------------------------
-- Its own salt, not the trial one. Two lists salted the same way can be joined
-- against each other, and "which of the firms that blocked this person also gave
-- them a trial" is not a question this schema should be able to answer.

INSERT INTO app_settings (key, value)
VALUES ('suppression_salt', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION app.suppression_hash(p_email text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  -- Normalised first, or the same person blocked as `Ali@Firma.com` would be
  -- written to again as `ali@firma.com`. Built-in sha256 rather than pgcrypto's
  -- digest(): it is core PostgreSQL, so this does not depend on an extension
  -- being present in the search path of a function that deliberately has none.
  SELECT encode(
    sha256(convert_to(
      lower(btrim(p_email)) || (SELECT value FROM public.app_settings WHERE key = 'suppression_salt'),
      'UTF8'
    )),
    'hex'
  );
$$;

COMMENT ON FUNCTION app.suppression_hash(text) IS
  'Bastırma listesi anahtarı: sha256(normalleştirilmiş adres || tuz). Elinde adres olan sorabilir; listeden adres üretilemez.';

REVOKE ALL ON FUNCTION app.suppression_hash(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.suppression_hash(text) TO mr_app;

--------------------------------------------------------------------------------
-- 2. The list stops holding addresses
--------------------------------------------------------------------------------

ALTER TABLE suppression_list ADD COLUMN email_hash text;

UPDATE suppression_list SET email_hash = app.suppression_hash(email) WHERE email_hash IS NULL;

ALTER TABLE suppression_list
  DROP CONSTRAINT IF EXISTS suppression_list_org_email_unique,
  DROP COLUMN email,
  ALTER COLUMN email_hash SET NOT NULL,
  ADD CONSTRAINT suppression_list_org_hash_unique UNIQUE (org_id, email_hash),
  ADD CONSTRAINT suppression_list_hash_shape CHECK (email_hash ~ '^[0-9a-f]{64}$');

COMMENT ON TABLE suppression_list IS
  'Bir daha yazılmayacak adresler: sert dönüşler, şikayetler ve abonelikten çıkışlar. Adres değil, tuzlanmış özeti tutulur — kişi silinse de yasak durur.';
COMMENT ON COLUMN suppression_list.email_hash IS
  'app.suppression_hash(adres). Kişinin kaydı silindikten sonra da yasağı ayakta tutar ve kendisi adres içermez.';

--------------------------------------------------------------------------------
-- 3. The gate that reads it
--------------------------------------------------------------------------------
-- Re-emitted because it compared `sl.email = v_recipient.email`, and dropping a
-- column does not check function bodies: the first thing to notice would have
-- been a delivery failing at claim time, in the worker, hours after approval.

CREATE OR REPLACE FUNCTION app.assert_delivery_send_is_permitted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_recipient record;
BEGIN
  IF NEW.status = 'sending' THEN
    SELECT r.email, r.opted_out_at, r.deleted_at, r.org_id
      INTO v_recipient
      FROM public.recipients r
     WHERE r.id = NEW.recipient_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Delivery references a recipient that no longer exists.'
        USING ERRCODE = 'foreign_key_violation';
    END IF;

    IF v_recipient.opted_out_at IS NOT NULL THEN
      RAISE EXCEPTION
        'Bu alıcı aboneliği bıraktı; gönderim yapılamaz (ETK).'
        USING ERRCODE = 'check_violation';
    END IF;

    IF v_recipient.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'Bu alıcı silinmiş; gönderim yapılamaz.'
        USING ERRCODE = 'check_violation';
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.suppression_list sl
       WHERE sl.org_id = v_recipient.org_id
         AND sl.email_hash = app.suppression_hash(v_recipient.email)
    ) THEN
      RAISE EXCEPTION
        'Bu adres bastırma listesinde; gönderim yapılamaz.'
        USING ERRCODE = 'check_violation';
    END IF;

    IF NOT app.org_has_entitlement(NEW.org_id, 'client_delivery.enabled') THEN
      RAISE EXCEPTION
        'This firm''s package does not include client delivery.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;

  IF NEW.status = 'sent' AND OLD.status <> 'sending' THEN
    RAISE EXCEPTION
      'A delivery may only be marked sent after it was claimed for sending, so that the consent gate cannot be skipped.'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

--------------------------------------------------------------------------------
-- 4. Honouring the click
--------------------------------------------------------------------------------
-- All of it in one function, in one transaction, because the failure mode is
-- specific: record the opt-out, leave a queued email in place, and the next
-- worker pass sends one more message to somebody who has just said stop. That
-- is both the legal failure and the one they remember.
--
-- Not granted to mr_app. The endpoint that calls this is the only unauthenticated
-- one in the product, it carries no tenant context and it crosses firms by
-- necessity - the token is all there is - so it runs on the owner connection, as
-- it did before. What changed is that the work moved into one transaction the
-- API cannot get half-way through.
--
-- Idempotent: a second click, a prefetching mail client and a retry all reach
-- the same state. The second call finds the token already rewritten by the
-- erasure and returns "not found", which is the correct answer to give a caller
-- and indistinguishable from an invented token.

CREATE OR REPLACE FUNCTION app.honour_unsubscribe(p_token text)
RETURNS TABLE (found boolean, erased boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_recipient record;
  v_erased    boolean;
BEGIN
  SELECT r.id, r.org_id, r.email INTO v_recipient
    FROM public.recipients r
   WHERE r.unsubscribe_token = p_token
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, false;
    RETURN;
  END IF;

  -- The opt-out itself, which is the fact ETK asks about and the one thing here
  -- that must be true before anything else is touched.
  UPDATE public.recipients r
     SET opted_out_at = COALESCE(r.opted_out_at, now())
   WHERE r.id = v_recipient.id;

  -- The block, which outlives the person. Written from the address while we
  -- still have it, one statement before it stops existing.
  INSERT INTO public.suppression_list (org_id, email_hash, reason)
  VALUES (v_recipient.org_id, app.suppression_hash(v_recipient.email), 'unsubscribe')
  ON CONFLICT (org_id, email_hash) DO NOTHING;

  -- Nothing already queued may go out.
  UPDATE public.delivery_items di
     SET status = 'cancelled',
         cancelled_reason = 'Alıcı abonelikten çıktı.'
   WHERE di.recipient_id = v_recipient.id AND di.status IN ('pending', 'bundled');

  UPDATE public.deliveries d
     SET status = 'cancelled', failure_reason = 'Alıcı abonelikten çıktı.'
   WHERE d.recipient_id = v_recipient.id AND d.status IN ('pending', 'sending');

  -- The audit entry goes in before the erasure, while there is still a row to
  -- describe. It names no address: the subject id is enough to find the record,
  -- and the record no longer contains the person.
  INSERT INTO public.audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
  VALUES (v_recipient.org_id, NULL, 'recipient.opted_out', 'recipients',
          v_recipient.id, '{"channel":"one_click","erased":true}'::jsonb);

  -- And now the person. The same in-place erasure an erasure request performs:
  -- the row survives because `deliveries` references it ON DELETE RESTRICT and
  -- those rows are the firm's ETK proof for three years, but nothing personal
  -- is left in it. The address, the profile, the consent note and the token all
  -- go; consent_source and consent_at stay, because they are facts about the
  -- consent rather than about the person.
  v_erased := app.erase_recipient(v_recipient.id);

  INSERT INTO public.audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
  VALUES (v_recipient.org_id, NULL, 'personal_data.erased', 'recipients',
          v_recipient.id,
          jsonb_build_object('reason', 'unsubscribe', 'erased', v_erased));

  RETURN QUERY SELECT true, v_erased;
END;
$$;

COMMENT ON FUNCTION app.honour_unsubscribe(text) IS
  'Abonelikten çıkışı uygular: çıkış kaydedilir, adres özeti bastırma listesine yazılır, kuyruktakiler iptal edilir ve müvekkilin kişisel verisi yerinde silinir. Tek işlem.';

REVOKE ALL ON FUNCTION app.honour_unsubscribe(text) FROM PUBLIC;

--------------------------------------------------------------------------------
-- 5. An erasure request takes the suppression entry with it
--------------------------------------------------------------------------------
-- It no longer has to. The entry holds a hash, so there is nothing left in it to
-- take - which is the point of the change and worth stating where somebody
-- looking for the deletion will look for it.

COMMENT ON FUNCTION app.erase_recipient(uuid) IS
  'Müvekkilin kişisel verisini yerinde siler; satır kalır çünkü deliveries ona bağlıdır (ETK, 3 yıl). Bastırma listesi girdisi kalır ve adres içermez.';
