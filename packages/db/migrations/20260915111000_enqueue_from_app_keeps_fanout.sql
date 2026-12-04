-- The application's door to the queues, with every job it had.
--
-- 20260915110000 rebuilt app.enqueue_from_app to carry the translation's
-- language, from the definition in 20260914111000 - and the function had been
-- rebuilt once since, by 20260914120000, to let a firm re-target its own drafts
-- after changing a client ('fanout'). That branch was lost: adding or importing
-- a client failed with "The application may not queue this job: fanout". The
-- live tests caught it the same hour (client import and the first-day run on
-- mr_app); nothing had been deployed.
--
-- Rebuilt here from the latest definition, with the language kept. A CREATE OR
-- REPLACE of this function has to start from the newest migration that defines
-- it, not from the one whose name says what it is.

CREATE OR REPLACE FUNCTION app.enqueue_from_app(p_queue text, p_payload jsonb)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org      uuid := app.current_org_id();
  v_summary  uuid;
  v_language text;
BEGIN
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'enqueue_from_app needs a tenant context (see withTenant).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_queue = 'deliver' AND p_payload ? 'bundleForOrgId' THEN
    IF (p_payload->>'bundleForOrgId') IS DISTINCT FROM v_org::text THEN
      RAISE EXCEPTION 'A firm may only start its own delivery run.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- Rebuilt rather than passed through: only these two fields reach the queue.
    RETURN app.enqueue('deliver', jsonb_build_object(
      'bundleForOrgId', v_org::text,
      'immediate', coalesce((p_payload->>'immediate')::boolean, false)
    ));
  END IF;

  IF p_queue = 'summarise' AND p_payload->>'job' = 'translate' THEN
    v_summary := (p_payload->>'summaryId')::uuid;
    v_language := coalesce(p_payload->>'language', 'en');
    IF v_language NOT IN ('en', 'de') THEN
      RAISE EXCEPTION 'No translation into "%" is offered.', v_language
        USING ERRCODE = 'invalid_parameter_value';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.drafts d WHERE d.org_id = v_org AND d.summary_id = v_summary
    ) THEN
      RAISE EXCEPTION 'A firm may only ask for the translation of a summary it has a draft of.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN app.enqueue_once('summarise', jsonb_build_object(
      'job', 'translate',
      'summaryId', v_summary::text,
      'language', v_language,
      'retry', coalesce((p_payload->>'retry')::boolean, false)
    ));
  END IF;

  -- Once per burst: a firm toggling ten clients' segments queues one pass.
  IF p_queue = 'fanout' AND p_payload ? 'retargetOrgId' THEN
    IF (p_payload->>'retargetOrgId') IS DISTINCT FROM v_org::text THEN
      RAISE EXCEPTION 'A firm may only re-target its own drafts.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN app.enqueue_once('fanout', jsonb_build_object('retargetOrgId', v_org::text));
  END IF;

  RAISE EXCEPTION 'The application may not queue this job: %', p_queue
    USING ERRCODE = 'insufficient_privilege';
END;
$$;
