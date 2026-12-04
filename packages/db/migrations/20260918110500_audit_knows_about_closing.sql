-- The audit log learns the two words for closing.
--
-- Its own migration because `audit_action` is an enum, and a value added in one
-- transaction cannot be used by a statement in the same one. The function that
-- writes them (app.close_account, 20260918110000) only names them at runtime,
-- so the order between these two files does not matter - but a test that closes
-- an account in the same transaction as the ALTER would fail, which is exactly
-- how this was found.

ALTER TYPE audit_action ADD VALUE IF NOT EXISTS 'account.closed';
ALTER TYPE audit_action ADD VALUE IF NOT EXISTS 'membership.left';
