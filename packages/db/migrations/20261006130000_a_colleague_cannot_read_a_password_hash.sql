-- A colleague cannot read a password hash.
--
-- `packages/db/src/auth.ts` has said since 2026-09-25 that mr_app "holds no
-- privilege" on `users.password_hash` and `users.recovery_code_hash`. The
-- catalogue disagreed: 0001_rls.sql granted SELECT on the whole table, the
-- org_isolation policy lets a member see every member of their firm, and so any
-- request - or anybody running SQL as mr_app - could read a colleague's scrypt
-- hash and recovery-code hash and try passwords against them offline. Found by
-- an outside review on 2026-10-06 and confirmed with has_column_privilege.
--
-- Nothing in the API needs either column through mr_app. Traced: sign-in,
-- recovery and every password change go through SECURITY DEFINER functions
-- (begin_sign_in, recovery_code_for, set_password, reset_member_password ...),
-- and the three direct reads of `users` on the request connection - the member
-- list, the invitation list, the legal register - select `username` alone.
--
-- Same method as 20260919140000 for the mailbox secret: Postgres cannot take
-- one column out of a table-level SELECT, so the grant is rebuilt with only the
-- columns a request reads. The lockout state (`sign_in_failures`,
-- `locked_until`, `recovery_code_set_at`) stays out too: no request reads it,
-- and whether a colleague's account is locked is not a colleague's business.
-- A column added to `users` later is unreadable by mr_app until granted here -
-- the direction a credentials table should fail in.

REVOKE SELECT ON users FROM mr_app;

GRANT SELECT (
  id,
  username,
  password_updated_at,
  created_at,
  updated_at
) ON users TO mr_app;
