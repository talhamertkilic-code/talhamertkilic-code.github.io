-- The panel needs to know, on its own, whether the subscription is still live.
--
-- `authenticate()` already refuses every gated route with 402 the moment a
-- trial or subscription lapses (`app.subscription_is_live`), and the money in
-- CLAUDE.md's own words is "Büronuzun taslakları, takip listesi ve ayarları
-- silinmedi" - lapsing never deletes anything, it only closes the door until
-- payment reopens it. That half already works.
--
-- What was missing is the half `GET /ben` needs to draw the *right* screen
-- before the door slams: `app.current_context` returned `subscription_status`
-- as a bare string ('trialing', 'active', 'past_due', ...), and a status string
-- is not the same question as "is it live right now". A trial in 'trialing'
-- status can be five days from expiring or five seconds from it, and a
-- `past_due` subscription is live for fourteen days and dead on the fifteenth -
-- the panel cannot tell the difference without asking the same rule
-- `authenticate()` asks. Reimplementing that rule in TypeScript would be the
-- exact drift CLAUDE.md warns about: two copies of one decision that disagree
-- the day one of them is edited.
--
-- So `app.current_context` now calls `app.subscription_is_live` itself, the
-- one authority already used at the door, and hands the period's end date along
-- with it so the panel can count down to the same moment the lock happens
-- rather than to a guess.
--
-- Re-emitted from the live catalogue (`pg_get_functiondef`), not from
-- 20260925103000's text, per the house rule that cost a role check once
-- already (20260925107000).

DROP FUNCTION IF EXISTS app.current_context(uuid);

CREATE FUNCTION app.current_context(p_user_id uuid)
RETURNS TABLE(
  user_id uuid, username text, org_id uuid, org_slug text, role public.membership_role,
  plan_key text, plan_name_tr text, pricing_mode text, subscription_status text,
  -- The two additions. Both null when there is no subscription row at all,
  -- which `subscription_is_live` already treats as "not live".
  subscription_live boolean,
  current_period_end timestamptz,
  client_delivery boolean, dpa_accepted_at timestamptz, pending_legal text[],
  active_sources integer, available_sources integer,
  seat_limit integer, seats_used integer, backfilled_at timestamptz
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT
    u.id, u.username,
    o.id, o.slug,
    m.role,
    p.key, p.name_tr, p.pricing_mode::text,
    s.status::text,
    coalesce(app.subscription_is_live(o.id), false),
    s.current_period_end,
    app.org_has_entitlement(o.id, 'client_delivery.enabled'),
    o.dpa_accepted_at,
    app.pending_legal_documents(u.id, o.id),
    (SELECT count(*)::integer FROM public.org_sources os
       JOIN public.sources src ON src.id = os.source_id
      WHERE os.org_id = o.id AND os.is_enabled AND src.status = 'active'),
    (SELECT count(*)::integer FROM public.sources WHERE status = 'active'),
    app.seat_limit(o.id),
    app.seats_in_use(o.id),
    o.backfilled_at
  FROM public.users u
  JOIN public.memberships m ON m.user_id = u.id
  JOIN public.organizations o ON o.id = m.org_id
  LEFT JOIN public.subscriptions s ON s.org_id = o.id
  LEFT JOIN public.plans p ON p.id = s.plan_id
  WHERE u.id = p_user_id
  ORDER BY m.created_at
  LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION app.current_context(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.current_context(uuid) TO mr_app;

COMMENT ON FUNCTION app.current_context(uuid) IS
  'GET /ben''in okuduğu tek satır. subscription_live, app.subscription_is_live ile aynı otoriteyi kullanır - panelin kendi kopyasını yazıp otoriteden ayrışmasını önler.';
