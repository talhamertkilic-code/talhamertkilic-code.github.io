-- The audit log can say a reset code was sent.
--
-- `app.issue_password_reset_code` (20261005100000) writes
-- 'auth.password_reset_code_sent', and `audit_action` is an enum that did not
-- have it: the first issue failed with "invalid input value for enum", found by
-- password-reset.live.test.ts before any code was ever mailed. The function was
-- right and the type was behind it.
--
-- Its own file, for the trap CLAUDE.md records: an enum value added inside a
-- transaction cannot be used until that transaction commits.

ALTER TYPE public.audit_action ADD VALUE IF NOT EXISTS 'auth.password_reset_code_sent';
