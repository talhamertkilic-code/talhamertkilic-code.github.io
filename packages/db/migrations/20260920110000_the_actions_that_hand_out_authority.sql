-- The actions that hand out authority get names of their own.
--
-- Approving a draft is the act that lets an email leave the firm, and only a
-- lawyer or an owner may do it (red line #2). Which means the act that *makes*
-- somebody a lawyer is the one that grants that authority - and until now it
-- left no trace at all: no audit entry for an invitation, for somebody joining,
-- for a role being changed, or for a member being taken out. The firm could see
-- who approved a letter and not who gave that person the right to.
--
-- Four values here; the entries themselves are written by the triggers in the
-- migration that follows, because a new enum value cannot be used in the
-- transaction that adds it.

ALTER TYPE audit_action ADD VALUE IF NOT EXISTS 'membership.invited';
ALTER TYPE audit_action ADD VALUE IF NOT EXISTS 'membership.joined';
ALTER TYPE audit_action ADD VALUE IF NOT EXISTS 'membership.role_changed';
ALTER TYPE audit_action ADD VALUE IF NOT EXISTS 'membership.removed';
