-- A firm's watch list: the laws it follows, and every instrument that touches one.
--
-- Asked for 2026-09-14 (panel improvements: "a solo lawyer should say I would
-- use this"). A data-protection practice follows 6698; a litigator follows
-- 6100 and 2004. What they need to hear about is every instrument citing or
-- amending one of those, whatever its subject - including a subject the firm's
-- own relevance rules have moved aside.
--
--   1. document_law_refs: which laws a document cites or amends, read once per
--      document by rule (@mr/core extractLawReferences) - global content, like
--      the compliance calendar's dates.
--   2. watched_laws: the firm's list. A law number is public; the list holds
--      nothing about a person.
--   3. A draft citing a watched law is never demoted by a relevance rule, the
--      same promise the rules already make for critical instruments.

--------------------------------------------------------------------------------
-- 1. Which laws a document cites
--------------------------------------------------------------------------------

CREATE TABLE document_law_refs (
  document_id       uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  law_number        integer NOT NULL,
  relation          text NOT NULL,
  extractor_version text NOT NULL,
  PRIMARY KEY (document_id, law_number),
  CONSTRAINT document_law_refs_number_range CHECK (law_number BETWEEN 1 AND 9999),
  CONSTRAINT document_law_refs_relation_valid CHECK (relation IN ('amends', 'mentions'))
);

CREATE INDEX document_law_refs_law_idx ON document_law_refs (law_number);

ALTER TABLE document_law_refs ENABLE ROW LEVEL SECURITY;
CREATE POLICY content_read ON document_law_refs FOR SELECT TO mr_app USING (true);
GRANT SELECT ON document_law_refs TO mr_app;

-- Read, not just "has references": a document that cites nothing is marked too,
-- or the reader would go through it again on every run.
ALTER TABLE documents ADD COLUMN law_refs_scanned_version text;

--------------------------------------------------------------------------------
-- 2. The firm's list
--------------------------------------------------------------------------------

CREATE TABLE watched_laws (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  law_number          integer NOT NULL,
  created_by_user_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT watched_laws_number_range CHECK (law_number BETWEEN 1 AND 9999),
  CONSTRAINT watched_laws_one_per_law UNIQUE (org_id, law_number)
);

CREATE INDEX watched_laws_law_idx ON watched_laws (law_number);
CREATE INDEX watched_laws_created_by_idx ON watched_laws (created_by_user_id);

ALTER TABLE watched_laws ENABLE ROW LEVEL SECURITY;
ALTER TABLE watched_laws FORCE ROW LEVEL SECURITY;

CREATE POLICY org_isolation ON watched_laws
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

GRANT SELECT, INSERT, DELETE ON watched_laws TO mr_app;

--------------------------------------------------------------------------------
-- 3. A watched law is never moved aside
--------------------------------------------------------------------------------

-- As in 20260914130000, with one more exception beside "critical": a document
-- citing a law the firm watches. Invoker's rights, as before.
CREATE OR REPLACE FUNCTION app.demoting_rule(p_org uuid, p_document uuid)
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
  WHERE doc.urgency <> 'critical'
    AND NOT EXISTS (
      SELECT 1
        FROM public.document_law_refs lr
        JOIN public.watched_laws w ON w.law_number = lr.law_number AND w.org_id = p_org
       WHERE lr.document_id = p_document
    );
$$;
