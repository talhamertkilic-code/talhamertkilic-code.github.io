-- The two doors that read the token themselves.
--
-- 20261005130000 made `authenticate()` refuse an access token issued before the
-- password last changed. Two endpoints verify the token without it, on purpose:
-- `GET /ben` (it reads `app.current_context`, which also serves a firm that is
-- lapsed or has texts outstanding) and `POST /davet/kabul` (its caller has no
-- membership yet, which is exactly what `app.resolve_membership` refuses). The
-- end-to-end run of the mailed reset code found the first: after the reset, the
-- old token still answered GET /ben with 200.
--
-- Both need only one fact, so this is one small function rather than a second
-- reshaping of `app.current_context`. Granted to mr_app: it says when a password
-- changed, about the user the verified token names, and nothing else.

CREATE OR REPLACE FUNCTION app.password_changed_at(p_user_id uuid)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.password_updated_at FROM public.users u WHERE u.id = p_user_id;
$$;

COMMENT ON FUNCTION app.password_changed_at(uuid) IS
  'Şifrenin son değiştiği an. Bu andan önce verilmiş erişim jetonu, authenticate() dışından jeton doğrulayan uçlarda da reddedilir.';

REVOKE ALL ON FUNCTION app.password_changed_at(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.password_changed_at(uuid) TO mr_app;
