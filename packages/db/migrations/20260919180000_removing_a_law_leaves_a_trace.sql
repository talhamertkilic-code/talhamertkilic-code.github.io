-- Removing a law from the watch list leaves a trace.
--
-- Adding one records who did it (`watched_laws.created_by_user_id`). Removing
-- one deleted the row and with it the only evidence that the firm ever followed
-- that law - so "why did we not see the amendment to 6102?" had no answer.
--
-- It is not personal data and not a red line; it is the kind of question a firm
-- asks itself three months later, and the audit log is where this project keeps
-- answers to that question.
--
-- Alone in its own migration because a new enum value cannot be used in the
-- transaction that adds it (CLAUDE.md, third trap): the writes are in
-- `watchLaw` and `unwatchLaw`, which run later.

ALTER TYPE audit_action ADD VALUE IF NOT EXISTS 'org.watched_laws_changed';
