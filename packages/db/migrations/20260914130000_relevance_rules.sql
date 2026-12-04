-- The inbox learns what a firm does not read - and asks before it acts.
--
-- A firm that follows twenty institutions sees regulations it will never act
-- on: a litigation boutique gets capital-markets circulars, a fintech practice
-- gets family-law amendments. Discarding them one by one, every morning, is
-- the chore that makes a lawyer stop opening the inbox - and then the one that
-- mattered is missed.
--
-- What changes (asked for 2026-09-14, item 8 of the evaluation):
--
--   1. A discard says why, from a short closed list, so "not our subject" can be
--      told apart from "the summary was wrong" - the second is a quality signal
--      and must never teach the inbox to hide a regulation.
--   2. From those reasons the product suggests a rule - "you closed four
--      criminal-law items this month and approved none; move them to low
--      priority?" - and the lawyer decides. Nothing is demoted on the product's
--      own judgement, and a declined suggestion is not repeated.
--   3. A rule moves matching drafts to a "Düşük öncelik" tab: still in the
--      inbox, still searchable, left out of the notification email. A critical
--      instrument is never demoted, whatever the rules say - a missed critical
--      regulation is the failure the product exists to prevent.

--------------------------------------------------------------------------------
-- 1. Why a draft was discarded
--------------------------------------------------------------------------------

ALTER TABLE drafts
  ADD COLUMN discard_category text,
  ADD CONSTRAINT drafts_discard_category_valid CHECK (discard_category IS NULL OR discard_category IN (
    'not_relevant_topic', 'not_relevant_source', 'too_minor', 'summary_wrong', 'duplicate', 'other'
  ));

--------------------------------------------------------------------------------
-- 2. The rules a firm has accepted, and the suggestions it declined
--------------------------------------------------------------------------------

CREATE TABLE relevance_rules (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind                text NOT NULL,
  topic               text,
  source_id           uuid REFERENCES sources(id) ON DELETE CASCADE,
  -- `declined` is a suggestion the firm said no to: kept so it is not asked again.
  state               text NOT NULL,
  decided_by_user_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT relevance_rules_kind_valid CHECK (kind IN ('topic', 'source')),
  CONSTRAINT relevance_rules_state_valid CHECK (state IN ('active', 'declined')),
  CONSTRAINT relevance_rules_shape CHECK (
    (kind = 'topic' AND topic IS NOT NULL AND source_id IS NULL)
    OR (kind = 'source' AND source_id IS NOT NULL AND topic IS NULL)
  ),
  -- A closed list, like every other label about a regulation.
  CONSTRAINT relevance_rules_topic_valid CHECK (topic IS NULL OR ARRAY[topic] <@ ARRAY[
    'tax', 'capital_markets', 'banking', 'data_protection', 'competition',
    'labour', 'intellectual_property', 'incentives_and_grants', 'foreign_trade',
    'energy', 'insurance', 'public_procurement', 'aml_and_fx', 'corporate',
    'procedure_and_enforcement', 'real_estate', 'consumer', 'health', 'criminal',
    'family_and_inheritance', 'administrative', 'it_and_telecom', 'environment'
  ]::text[])
);

CREATE UNIQUE INDEX relevance_rules_one_per_subject
  ON relevance_rules (org_id, kind, coalesce(topic, ''), coalesce(source_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX relevance_rules_source_idx ON relevance_rules (source_id) WHERE source_id IS NOT NULL;
CREATE INDEX relevance_rules_decided_by_idx ON relevance_rules (decided_by_user_id);

CREATE TRIGGER relevance_rules_touch_updated_at
  BEFORE UPDATE ON relevance_rules
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

ALTER TABLE relevance_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE relevance_rules FORCE ROW LEVEL SECURITY;

CREATE POLICY org_isolation ON relevance_rules
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON relevance_rules TO mr_app;

--------------------------------------------------------------------------------
-- 3. Priority, decided in one place
--------------------------------------------------------------------------------

ALTER TABLE drafts
  ADD COLUMN priority text NOT NULL DEFAULT 'normal',
  ADD COLUMN demoted_by_rule_id uuid REFERENCES relevance_rules(id) ON DELETE SET NULL,
  ADD CONSTRAINT drafts_priority_valid CHECK (priority IN ('normal', 'low'));

-- demoted_by_rule_id says why a draft is low. It is informational rather than a
-- constraint: a rule is never deleted by the product - switching one off sets it
-- to `declined`, so it is not suggested again - and every change to the rules is
-- followed by app.reprioritise_open_drafts, which sets the two together.

CREATE INDEX drafts_demoted_by_rule_idx ON drafts (demoted_by_rule_id) WHERE demoted_by_rule_id IS NOT NULL;

-- The rule that demotes this document for this firm, or null.
--
-- A source rule demotes everything from the source. A topic rule demotes a
-- document only when every one of its topics is demoted: an instrument about
-- tax and real estate still reaches a firm that demoted real estate, because
-- it may well care about the tax. A critical document is never demoted.
--
-- Invoker's rights, on purpose: the pipeline calls it as the owner, the API as
-- mr_app inside the firm's tenant context, and each sees exactly the rules it
-- should.
CREATE FUNCTION app.demoting_rule(p_org uuid, p_document uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH doc AS (
    SELECT d.source_id, coalesce(t.topics, '{}'::text[]) AS topics, coalesce(t.urgency, 'normal') AS urgency
      FROM public.documents d
      LEFT JOIN public.document_tags t ON t.document_id = d.id
     WHERE d.id = p_document
  ),
  demoted_topics AS (
    SELECT r.id, r.topic FROM public.relevance_rules r
     WHERE r.org_id = p_org AND r.state = 'active' AND r.kind = 'topic'
  )
  SELECT coalesce(
    (SELECT r.id FROM public.relevance_rules r, doc
      WHERE r.org_id = p_org AND r.state = 'active' AND r.kind = 'source' AND r.source_id = doc.source_id
      LIMIT 1),
    (SELECT (SELECT dt.id FROM demoted_topics dt WHERE dt.topic = doc.topics[1] LIMIT 1)
       FROM doc
      WHERE cardinality(doc.topics) > 0
        AND doc.topics <@ ARRAY(SELECT dt.topic FROM demoted_topics dt))
  )
  FROM doc
  WHERE doc.urgency <> 'critical';
$$;

REVOKE ALL ON FUNCTION app.demoting_rule(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.demoting_rule(uuid, uuid) TO mr_app;

-- Every draft is born with its priority, whichever path creates it - the live
-- pipeline, a new firm's thirty days, anything written later.
CREATE FUNCTION app.draft_priority_on_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_rule uuid;
BEGIN
  v_rule := app.demoting_rule(NEW.org_id, NEW.document_id);
  IF v_rule IS NOT NULL THEN
    NEW.priority := 'low';
    NEW.demoted_by_rule_id := v_rule;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER drafts_priority_on_insert
  BEFORE INSERT ON drafts
  FOR EACH ROW EXECUTE FUNCTION app.draft_priority_on_insert();

-- Re-decide the priority of a firm's open drafts after its rules change.
-- Approved and closed drafts keep what they had: priority is about what waits
-- in the inbox, and a decided draft is no longer waiting.
CREATE FUNCTION app.reprioritise_open_drafts(p_org uuid)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_changed integer;
BEGIN
  WITH decided AS (
    SELECT d.id, app.demoting_rule(d.org_id, d.document_id) AS rule_id
      FROM public.drafts d
     WHERE d.org_id = p_org AND d.status IN ('pending_review', 'edited')
  )
  UPDATE public.drafts d
     SET priority = CASE WHEN decided.rule_id IS NULL THEN 'normal' ELSE 'low' END,
         demoted_by_rule_id = decided.rule_id
    FROM decided
   WHERE d.id = decided.id
     AND (d.priority, d.demoted_by_rule_id) IS DISTINCT FROM
         (CASE WHEN decided.rule_id IS NULL THEN 'normal' ELSE 'low' END, decided.rule_id);
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  RETURN v_changed;
END;
$$;

REVOKE ALL ON FUNCTION app.reprioritise_open_drafts(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reprioritise_open_drafts(uuid) TO mr_app;

--------------------------------------------------------------------------------
-- 4. Low priority is shown, not announced
--------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.due_notifications(p_now timestamptz DEFAULT now())
RETURNS TABLE (
  user_id        uuid,
  org_id         uuid,
  email          text,
  cadence        public.notification_cadence,
  pending_count  integer,
  critical_count integer
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH waiting AS (
    SELECT
      d.org_id,
      count(*)::int AS pending_count,
      count(*) FILTER (WHERE t.urgency = 'critical')::int AS critical_count,
      max(d.created_at) AS newest,
      max(d.created_at) FILTER (WHERE t.urgency = 'critical') AS newest_critical
    FROM public.drafts d
    LEFT JOIN public.document_tags t ON t.document_id = d.document_id
    WHERE d.status IN ('pending_review', 'edited')
      AND d.origin = 'live'
      AND d.priority = 'normal'
    GROUP BY d.org_id
  )
  SELECT
    p.user_id,
    p.org_id,
    u.email,
    p.cadence,
    w.pending_count,
    w.critical_count
  FROM public.notification_preferences p
  JOIN public.users u ON u.id = p.user_id
  JOIN waiting w ON w.org_id = p.org_id
  WHERE p.cadence <> 'off'
    AND EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.user_id = p.user_id AND m.org_id = p.org_id
    )
    AND (
      (p.critical_immediately AND w.newest_critical IS NOT NULL
        AND (p.last_notified_at IS NULL OR p.last_notified_at < w.newest_critical))

      OR (p.cadence = 'immediate'
        AND (p.last_notified_at IS NULL OR p.last_notified_at < w.newest))

      OR (p.cadence = 'daily'
        AND EXTRACT(hour FROM p_now AT TIME ZONE 'Europe/Istanbul')::int = p.daily_hour_local
        AND (
          p.last_notified_at IS NULL
          OR (p.last_notified_at AT TIME ZONE 'Europe/Istanbul')::date
             < (p_now AT TIME ZONE 'Europe/Istanbul')::date
        ))
    );
$$;
