-- The claim needed its own timestamp.
--
-- app.claim_delivery_for_sending read `updated_at` to decide whether a `sending`
-- row had been abandoned by a dead worker. It happens to hold the claim time
-- today, because the claim is the last thing that writes the row - but
-- `deliveries_touch_updated_at` rewrites that column on every update, so the
-- value means "last modified by anything" and any future write to a claimed row
-- silently extends the claim.
--
-- The way this surfaced is the argument for fixing it rather than reasoning it
-- safe: the recovery path could not be tested at all. Aging a row to prove a
-- stale claim can be retaken is undone by the touch trigger before the statement
-- returns, so the one behaviour that keeps a delivery from being stranded
-- forever had no test that could pass.

ALTER TABLE deliveries ADD COLUMN claimed_at timestamptz;

COMMENT ON COLUMN deliveries.claimed_at IS
  'Gönderimi üstlenen worker''ın bunu ne zaman yaptığı. updated_at değil: onu touch tetikleyicisi her güncellemede tazeliyor, yani ölmüş bir worker''ın bıraktığı claim hiç eskimezdi.';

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
           claimed_at = now(),
           attempt_count = attempt_count + 1
     WHERE id = p_delivery_id
       AND (
         status = 'pending'
         OR (status = 'sending'
             AND (claimed_at IS NULL OR claimed_at < now() - p_stale_after))
       )
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM claimed);
$$;

COMMENT ON FUNCTION app.claim_delivery_for_sending(uuid, interval) IS
  'Gönderimi üstlen: pending -> sending. İki worker aynı anda geçemez. Ölmüş bir worker''ın bıraktığı claim p_stale_after sonra yeniden alınabilir.';

REVOKE ALL ON FUNCTION app.claim_delivery_for_sending(uuid, interval) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.claim_delivery_for_sending(uuid, interval) TO mr_app;
