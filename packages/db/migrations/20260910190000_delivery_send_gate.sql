-- Consent was a WHERE clause, and a crash sent the same digest twice.
--
-- `loadSendableDelivery` re-checks every gate at send time and its comment is
-- right about why: consent is a current fact, and hours pass between bundling
-- and sending. But the check lives in one query. A second path to the provider -
-- a re-send button, a repair script, a second sender adapter - reaches a client
-- who asked us to stop, and ETK does not care which query we forgot.
--
-- The other half is worse and is not a defence-in-depth argument. A delivery
-- goes pending -> (provider call) -> sent, with nothing recorded in between. If
-- the worker dies after Gmail accepts the message and before markDeliverySent,
-- the row is still `pending`, the queue lease expires, another worker picks it
-- up, and the client gets the same digest a second time. Not a rare shape: it is
-- every crash, every deploy that restarts a worker mid-send.
--
-- The missing step was already designed. `delivery_status` has had a `sending`
-- value since the table was created and `loadSendableDelivery` already accepts
-- it - nothing ever set it. This builds the claim it was waiting for, and hangs
-- the consent gate on it, because the moment of claiming is the last moment
-- inside the database before the message leaves.

--------------------------------------------------------------------------------
-- 1. The gate
--------------------------------------------------------------------------------
-- Deliberately fires on entry to `sending` and not on `sent`. An opt-out
-- arriving between the claim and the provider's answer must not abort the write
-- that records what has already been delivered: that would leave the row
-- claimed, retry it, and send the message the opt-out was meant to prevent.
--
-- The second branch is what stops that reasoning from opening a hole. `sent` is
-- reachable only from `sending`, so no path can skip the gate by going straight
-- there - including the one this migration is replacing.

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
       WHERE sl.org_id = v_recipient.org_id AND sl.email = v_recipient.email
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

COMMENT ON FUNCTION app.assert_delivery_send_is_permitted() IS
  'Gönderimden önceki son kapı: rıza (çıkmış, silinmiş, bastırılmış) ve paket. sent durumuna yalnızca sending üzerinden geçilebilir, böylece kapı atlanamaz.';

DROP TRIGGER IF EXISTS deliveries_send_gate ON deliveries;
CREATE TRIGGER deliveries_send_gate
  BEFORE UPDATE ON deliveries
  FOR EACH ROW
  WHEN (NEW.status IS DISTINCT FROM OLD.status)
  EXECUTE FUNCTION app.assert_delivery_send_is_permitted();

--------------------------------------------------------------------------------
-- 2. The claim
--------------------------------------------------------------------------------
-- One statement, so two workers holding the same queue message cannot both pass
-- it. The loser gets false and defers rather than sending a duplicate.
--
-- A `sending` row older than p_stale_after is reclaimable, because a worker that
-- died mid-send leaves one behind and the alternative is a delivery that is
-- never retried at all. That window is where at-least-once delivery still shows
-- through: we cannot know whether the provider accepted the message before the
-- process disappeared. It narrows the duplicate from "every crash" to "a crash
-- inside this window", which is as far as this can honestly be taken without
-- the provider offering idempotency keys.

CREATE OR REPLACE FUNCTION app.claim_delivery_for_sending(
  p_delivery_id uuid,
  p_stale_after interval DEFAULT '10 minutes'
) RETURNS boolean
LANGUAGE sql
SET search_path = ''
AS $$
  WITH claimed AS (
    UPDATE public.deliveries
       SET status = 'sending',
           attempt_count = attempt_count + 1,
           updated_at = now()
     WHERE id = p_delivery_id
       AND (
         status = 'pending'
         OR (status = 'sending' AND updated_at < now() - p_stale_after)
       )
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM claimed);
$$;

COMMENT ON FUNCTION app.claim_delivery_for_sending(uuid, interval) IS
  'Gönderimi üstlen: pending -> sending. İki worker aynı anda geçemez. Ölmüş bir worker''ın bıraktığı eski claim p_stale_after sonra yeniden alınabilir.';

REVOKE ALL ON FUNCTION app.claim_delivery_for_sending(uuid, interval) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.claim_delivery_for_sending(uuid, interval) TO mr_app;
