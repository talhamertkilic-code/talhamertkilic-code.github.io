-- Partner: the tier whose terms are a conversation.
--
-- `plans.pricing_mode = 'contact'` has said so since the plans were defined, and
-- `users.max` is NULL for Partner because the seat count is negotiated like the
-- price. What was missing is the conversation itself: a firm that reads "contact
-- us" and wants to had nowhere to press.
--
-- This is that place. It is deliberately a stored request rather than a mailto
-- link, for three reasons: a mailto loses the firm's identity and we would have
-- to ask them who they are; nothing would record that they asked, so an
-- unanswered request would be invisible; and our own outbound mail is off, so
-- the only reliable way for us to learn about it is a row plus the operator
-- alert channel we already watch.

CREATE TYPE partner_inquiry_status AS ENUM ('open', 'contacted', 'closed');

CREATE TABLE partner_inquiries (
  id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,

  -- Who to call back. Taken from the member who asked rather than typed again,
  -- except the phone: we do not otherwise hold one, and a firm that wants to be
  -- called deserves to say how.
  requested_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  contact_phone text,

  -- What they need, in their words. The whole value of the tier is that the
  -- answer is built around their organisation, so this is the only field that
  -- matters and it is free text.
  message_tr text,
  /* Roughly how many people, so the first reply can be a real one. */
  expected_seats integer,

  status partner_inquiry_status NOT NULL DEFAULT 'open',
  responded_at timestamptz,
  /* Internal note, never shown to the firm. */
  internal_note text,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT partner_inquiries_seats_sane
    CHECK (expected_seats IS NULL OR (expected_seats > 0 AND expected_seats <= 10000)),
  CONSTRAINT partner_inquiries_phone_is_short CHECK (contact_phone IS NULL OR length(contact_phone) <= 32),
  CONSTRAINT partner_inquiries_message_is_bounded CHECK (message_tr IS NULL OR length(message_tr) <= 4000)
);

-- One open request per firm. Pressing the button twice is impatience, not a
-- second requirement, and two open rows means one of them goes unanswered while
-- somebody believes it was handled.
CREATE UNIQUE INDEX partner_inquiries_one_open_per_org
  ON partner_inquiries (org_id) WHERE status = 'open';

CREATE INDEX partner_inquiries_status_idx ON partner_inquiries (status, created_at DESC);
CREATE INDEX partner_inquiries_user_idx ON partner_inquiries (requested_by_user_id);

CREATE TRIGGER partner_inquiries_touch_updated_at
  BEFORE UPDATE ON partner_inquiries
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

ALTER TABLE partner_inquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_inquiries FORCE ROW LEVEL SECURITY;

CREATE POLICY org_isolation ON partner_inquiries
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

-- The firm may raise one and see its own. `status`, `responded_at` and
-- `internal_note` are ours: a firm marking its own request answered would make
-- the queue lie to us, and the internal note is not theirs to read even though
-- the row is.
GRANT SELECT, INSERT ON partner_inquiries TO mr_app;

--------------------------------------------------------------------------------
-- Raising one
--------------------------------------------------------------------------------
-- The alert is the point. Our own outbound mail is deliberately off, so nothing
-- would otherwise tell us a firm is waiting - and a Partner enquiry nobody
-- answers is worse than no Partner tier at all: the firm asked, we said we would
-- talk, and then nothing happened.

CREATE OR REPLACE FUNCTION app.raise_partner_inquiry(
  p_org_id         uuid,
  p_user_id        uuid,
  p_message_tr     text,
  p_expected_seats integer,
  p_contact_phone  text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id       uuid;
  v_org_name text;
BEGIN
  SELECT o.name INTO v_org_name FROM public.organizations o WHERE o.id = p_org_id;
  IF v_org_name IS NULL THEN
    RAISE EXCEPTION 'organization not found' USING ERRCODE = 'no_data_found';
  END IF;

  INSERT INTO public.partner_inquiries
    (org_id, requested_by_user_id, message_tr, expected_seats, contact_phone)
  VALUES (p_org_id, p_user_id, p_message_tr, p_expected_seats, p_contact_phone)
  ON CONFLICT (org_id) WHERE status = 'open' DO UPDATE
    SET message_tr = coalesce(excluded.message_tr, public.partner_inquiries.message_tr),
        expected_seats = coalesce(excluded.expected_seats, public.partner_inquiries.expected_seats),
        contact_phone = coalesce(excluded.contact_phone, public.partner_inquiries.contact_phone),
        updated_at = now()
  RETURNING id INTO v_id;

  -- The firm's name and the seat count, never the caller's address or phone.
  -- The alert is read in an operator view with a different retention rule from
  -- the table those details live in, and the row is one lookup away.
  PERFORM app.raise_alert(
    'partner:inquiry:' || p_org_id::text,
    'p2'::public.alert_severity,
    v_org_name || ' Partner paketi için görüşme talep etti' ||
      coalesce(' (yaklaşık ' || p_expected_seats::text || ' kullanıcı)', '') ||
      '. Talep kaydı: partner_inquiries ' || v_id::text || '.',
    NULL
  );

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION app.raise_partner_inquiry(uuid, uuid, text, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.raise_partner_inquiry(uuid, uuid, text, integer, text) TO mr_app;

--------------------------------------------------------------------------------
-- Retention
--------------------------------------------------------------------------------
-- A phone number and free text written by a person: personal data, held on the
-- basis of a request they made themselves. Three years, matching the audit
-- horizon, because a commercial conversation about a contract is the kind of
-- thing either side may need to refer back to.

INSERT INTO retention_policies (dataset, retention_days, action, max_rows_per_run, rationale_tr)
VALUES (
  'partner_inquiries',
  1095,
  'delete',
  1000,
  'Partner görüşme talepleri 3 yıl. Talebi bizzat büro açar; ticari bir sözleşme ' ||
  'görüşmesinin kaydı olarak iki taraf da geri dönmek isteyebilir. Telefon ve ' ||
  'serbest metin kişisel veridir, süre dolduğunda satır silinir.'
)
ON CONFLICT (dataset) DO NOTHING;
