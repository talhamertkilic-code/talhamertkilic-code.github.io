-- The audit action for a firm changing what its inbox demotes. Its own file:
-- a value added to an enum cannot be used in the transaction that adds it.

ALTER TYPE audit_action ADD VALUE IF NOT EXISTS 'org.relevance_rule_changed';
