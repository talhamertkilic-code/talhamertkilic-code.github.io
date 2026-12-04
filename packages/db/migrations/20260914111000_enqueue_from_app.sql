-- The application could not put anything on a queue.
--
-- Found 2026-09-14: `approveDraft` queues an immediate delivery for a critical
-- document with `app.enqueue('deliver', ...)`. Run by the worker or by the live
-- tests - both on the owner connection - that works. Run by the API, which
-- connects as mr_app, it fails with "permission denied for schema pgmq": app.enqueue
-- is not SECURITY DEFINER and mr_app has no rights on pgmq. The approval is one
-- transaction, so the failure took the whole approval with it - a lawyer
-- approving a critical regulation would have been refused. No firm had approved
-- one yet.
--
-- The fix is not to give mr_app the queues. A role that can write any payload
-- to any queue can start another firm's delivery run or a crawl nobody
-- scheduled. It gets one narrow door instead, which knows the two jobs the
-- application has reason to ask for and checks each against the firm the
-- request is acting for:
--
--   deliver   {bundleForOrgId, immediate}  - only for the current firm
--   summarise {job: translate, summaryId}  - only for a summary one of the
--                                            current firm's drafts points at
--
-- Everything else stays the worker's and the scheduler's.

CREATE FUNCTION app.enqueue_from_app(p_queue text, p_payload jsonb)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org     uuid := app.current_org_id();
  v_summary uuid;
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
    IF NOT EXISTS (
      SELECT 1 FROM public.drafts d WHERE d.org_id = v_org AND d.summary_id = v_summary
    ) THEN
      RAISE EXCEPTION 'A firm may only ask for the translation of a summary it has a draft of.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN app.enqueue_once('summarise', jsonb_build_object(
      'job', 'translate',
      'summaryId', v_summary::text,
      'retry', coalesce((p_payload->>'retry')::boolean, false)
    ));
  END IF;

  RAISE EXCEPTION 'The application may not queue this job: %', p_queue
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

REVOKE ALL ON FUNCTION app.enqueue_from_app(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.enqueue_from_app(text, jsonb) TO mr_app;

-- The general doors are the worker's and the scheduler's. mr_app could "execute"
-- them before, through PUBLIC, and fail one line later; now it cannot call them at
-- all, which says the same thing earlier and in plainer words.
REVOKE ALL ON FUNCTION app.enqueue(text, jsonb, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.enqueue_once(text, jsonb, integer) FROM PUBLIC;
