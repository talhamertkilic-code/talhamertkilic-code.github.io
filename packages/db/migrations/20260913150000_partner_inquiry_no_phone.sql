-- The Partner inquiry stops asking for a phone number.
--
-- Same decision as 20260913140000 (2026-09-13): keep what the service needs and
-- nothing else. The phone was optional and decided nothing - the request comes
-- from a signed-in member, and we answer at the address we already hold for
-- them. A number that is never collected cannot leak. No row carried one when
-- this was written.

--------------------------------------------------------------------------------
-- Raising one - without a phone parameter
--------------------------------------------------------------------------------
-- The parameter list changes, so the old signature is dropped rather than left
-- behind as a second overload that still accepts a number.

DROP FUNCTION IF EXISTS app.raise_partner_inquiry(uuid, uuid, text, integer, text);

CREATE FUNCTION app.raise_partner_inquiry(
  p_org_id         uuid,
  p_user_id        uuid,
  p_message_tr     text,
  p_expected_seats integer
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = p_org_id) THEN
    RAISE EXCEPTION 'organization not found' USING ERRCODE = 'no_data_found';
  END IF;

  INSERT INTO public.partner_inquiries
    (org_id, requested_by_user_id, message_tr, expected_seats)
  VALUES (p_org_id, p_user_id, p_message_tr, p_expected_seats)
  ON CONFLICT (org_id) WHERE status = 'open' DO UPDATE
    SET message_tr = coalesce(excluded.message_tr, public.partner_inquiries.message_tr),
        expected_seats = coalesce(excluded.expected_seats, public.partner_inquiries.expected_seats),
        updated_at = now()
  RETURNING id INTO v_id;

  -- The seat count and the row, never the caller's address or message: the
  -- alert is read in an operator view with a different retention rule.
  PERFORM app.raise_alert(
    'partner:inquiry:' || p_org_id::text,
    'p2'::public.alert_severity,
    'Bir büro Partner paketi için görüşme talep etti' ||
      coalesce(' (yaklaşık ' || p_expected_seats::text || ' kullanıcı)', '') ||
      '. Talep kaydı: partner_inquiries ' || v_id::text || '.',
    NULL
  );

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION app.raise_partner_inquiry(uuid, uuid, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.raise_partner_inquiry(uuid, uuid, text, integer) TO mr_app;

--------------------------------------------------------------------------------
-- The column, and the retention note that described it
--------------------------------------------------------------------------------
-- Dropping the column drops its length check with it.

ALTER TABLE partner_inquiries DROP COLUMN contact_phone;

UPDATE retention_policies
   SET rationale_tr = 'Partner görüşme talepleri 3 yıl. Talebi bizzat büro açar; ticari bir sözleşme görüşmesinin kaydı olarak iki taraf da geri dönmek isteyebilir. Serbest metin kişisel veri içerebilir, süre dolduğunda satır silinir. Telefon alınmaz.',
       updated_at = now()
 WHERE dataset = 'partner_inquiries';
