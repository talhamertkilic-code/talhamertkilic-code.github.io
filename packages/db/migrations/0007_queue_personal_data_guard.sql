-- Queue payloads carry identifiers, never personal data.
--
-- pgmq archives messages rather than deleting them, so an email address written
-- into a job would outlive the recipient row it belongs to - defeating both our
-- retention policy and any erasure request. Workers therefore receive ids and
-- resolve them against the tables, where retention and RLS actually apply.
--
-- This is the same rule that keeps personal data out of AI prompts and out of
-- logs, applied to the queue. See CLAUDE.md red line #9.

CREATE OR REPLACE FUNCTION app.assert_no_personal_data(p_payload jsonb)
RETURNS void
LANGUAGE plpgsql IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_text text := p_payload::text;
BEGIN
  IF v_text ~* '[[:alnum:]._%+-]+@[[:alnum:].-]+\.[[:alpha:]]{2,}' THEN
    RAISE EXCEPTION
      'Queue payload contains an email address. Enqueue an id and let the worker resolve it (see docs/compliance/veri-yasam-dongusu.md).'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Turkish national id: 11 digits. Never collected by this product, so its
  -- presence means something upstream is very wrong.
  IF v_text ~ '"[^"]*"\s*:\s*"?[0-9]{11}"?' THEN
    RAISE EXCEPTION 'Queue payload looks like it contains a national id number.'
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

-- The only sanctioned way to enqueue. Application code calls this, never
-- pgmq.send directly, so the guard cannot be bypassed by forgetting it.
CREATE OR REPLACE FUNCTION app.enqueue(
  p_queue   text,
  p_payload jsonb,
  p_delay   integer DEFAULT 0
) RETURNS bigint
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  PERFORM app.assert_no_personal_data(p_payload);
  RETURN pgmq.send(p_queue, p_payload, p_delay);
END;
$$;

-- Queue archives age out like everything else. Without these rows the archive
-- would grow without limit and sit outside the retention policy entirely.
INSERT INTO retention_policies (dataset, retention_days, rationale_tr) VALUES
  ('pgmq_archive', 30,
   'İşlenmiş kuyruk mesajları 30 gün. Kişisel veri içermez (yalnızca kimlik alanları); hata ayıklama ve tekrar oynatma için tutulur.')
ON CONFLICT (dataset) DO NOTHING;
