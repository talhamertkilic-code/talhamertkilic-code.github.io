-- A changed password ends the access token too.
--
-- Every password change - your own, an owner's reset, the recovery code, the
-- mailed code - revokes the refresh tokens (`app.set_password`,
-- `app.reset_member_password`) and the screen says "tüm oturumlar kapatıldı".
-- The access token did not hear about it: it is verified by signature and looks
-- nothing up, so one already in somebody's hands kept working for up to fifteen
-- minutes. Measured 2026-10-05 in the end-to-end run of the mailed code: after
-- the reset, the old access token still answered GET /ben with 200.
--
-- Fifteen minutes is exactly the window a person resetting a stolen password is
-- trying to close. The fix costs no new query: `authenticate()` already calls
-- `app.resolve_membership` on every request, so the function now also returns
-- `users.password_updated_at`, and a token issued before it is refused.
--
-- Rebuilt from the catalog (pg_get_functiondef), not from the migration that
-- introduced it - the lesson of 20260925107000. A RETURNS TABLE cannot gain a
-- column through CREATE OR REPLACE, so it is dropped and recreated in this
-- transaction, with its grant.

DROP FUNCTION app.resolve_membership(uuid);

CREATE FUNCTION app.resolve_membership(p_user_id uuid)
RETURNS TABLE (
  user_id             uuid,
  org_id              uuid,
  role                public.membership_role,
  username            text,
  plan_key            text,
  subscription_status text,
  period_end          timestamptz,
  subscription_live   boolean,
  pending_legal       text[],
  password_updated_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.id, m.org_id, m.role, u.username,
         coalesce(p.key, 'solo'),
         coalesce(s.status::text, 'expired'),
         s.current_period_end,
         app.subscription_is_live(m.org_id),
         app.pending_legal_documents(u.id, m.org_id),
         u.password_updated_at
  FROM public.users u
  JOIN public.memberships m ON m.user_id = u.id
  JOIN public.organizations o ON o.id = m.org_id AND o.closed_at IS NULL
  LEFT JOIN public.subscriptions s ON s.org_id = m.org_id
  LEFT JOIN public.plans p ON p.id = s.plan_id
  WHERE u.id = p_user_id
  ORDER BY m.created_at
  LIMIT 1;
$$;

COMMENT ON FUNCTION app.resolve_membership(uuid) IS
  'Kimliği doğrulanmış kullanıcının üyeliği, paketi, aboneliğin canlılığı, bekleyen hukuki metinler ve şifrenin son değiştiği an. Bu andan önce verilmiş erişim jetonu reddedilir.';

REVOKE ALL ON FUNCTION app.resolve_membership(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_membership(uuid) TO mr_app;
