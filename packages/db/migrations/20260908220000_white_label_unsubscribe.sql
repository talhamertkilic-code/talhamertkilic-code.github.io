-- Keep our name out of the client's inbox.
--
-- The email is from the client's lawyer. Everything in it reads that way -
-- the sender, the signature, the firm's name - except the opt-out link, which
-- said `mevzuatradar.com` and so announced a third party the client never
-- engaged. For a law firm that is not a small blemish: the value they are paying
-- for is that the alert comes from them.
--
-- The link cannot simply be removed. ETK requires a working opt-out in every
-- commercial electronic message, and Gmail and Yahoo require one-click for bulk
-- senders. So it moves to a domain the firm owns, pointed at us by CNAME, and
-- falls back to ours only where a firm has not set one up.
--
-- Verification is the important half. A firm that types a domain it has not
-- actually pointed at us would produce an opt-out link that 404s, and a
-- commercial message whose unsubscribe link does not work is worse than one
-- carrying our name - it is the violation the link exists to prevent. So the
-- column is only used once we have confirmed the domain reaches us.

ALTER TABLE org_delivery_settings
  ADD COLUMN unsubscribe_base_url text,
  ADD COLUMN unsubscribe_verified_at timestamptz,

  -- https only, no path, no query: this is a host we build a URL under, and a
  -- value carrying a path would silently produce a link that resolves nowhere.
  ADD CONSTRAINT org_delivery_unsubscribe_is_https_host
    CHECK (
      unsubscribe_base_url IS NULL
      OR unsubscribe_base_url ~* '^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+/?$'
    ),

  -- A verification timestamp with no domain is meaningless, and would let a
  -- later insert of a domain inherit an approval it never earned.
  ADD CONSTRAINT org_delivery_unsubscribe_verified_needs_domain
    CHECK (unsubscribe_verified_at IS NULL OR unsubscribe_base_url IS NOT NULL);

COMMENT ON COLUMN org_delivery_settings.unsubscribe_base_url IS
  'The firm''s own domain for opt-out links, pointed here by CNAME. Used only once unsubscribe_verified_at is set: an unverified domain would produce an opt-out that does not work, which is worse than one carrying our name.';

--------------------------------------------------------------------------------
-- The address actually used when building a link
--------------------------------------------------------------------------------
-- One place, so the fallback cannot be forgotten at a call site and a firm
-- mid-setup cannot end up with a link to a domain that does not answer yet.

CREATE OR REPLACE FUNCTION app.unsubscribe_base(p_org_id uuid, p_default text)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT COALESCE(
    (
      SELECT rtrim(s.unsubscribe_base_url, '/')
      FROM public.org_delivery_settings s
      WHERE s.org_id = p_org_id
        AND s.unsubscribe_base_url IS NOT NULL
        AND s.unsubscribe_verified_at IS NOT NULL
    ),
    rtrim(p_default, '/')
  );
$$;

GRANT EXECUTE ON FUNCTION app.unsubscribe_base(uuid, text) TO mr_app;
