-- The OAuth handshake's short-lived half.
--
-- The callback arrives without a session: Google redirects the browser back to
-- us, and on a different origin from the app there is no cookie to read. So the
-- `state` parameter is the only thing carrying "which firm asked for this", and
-- everything below exists because that makes it a credential rather than a
-- nonce.
--
-- Without it, the callback would be an open endpoint that attaches a mailbox to
-- whichever org id it is handed - so anyone could make their own Gmail account
-- the sending identity of any law firm on the platform, and every client email
-- from then on would leave through them.

CREATE TABLE oauth_states (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  -- SHA-256 of the state, never the state itself. The value lives in a URL, in
  -- browser history and in Google's logs; storing it verbatim would mean a
  -- read-only leak of this table is enough to complete somebody else's handshake.
  state_hash    text NOT NULL UNIQUE,

  -- Set from the authenticated session that began the flow, and the only source
  -- of the firm's identity when the callback returns.
  org_id        uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider      public.email_provider NOT NULL,

  -- PKCE. Google does not require it for a confidential web client, but it costs
  -- one hash and removes the whole class of attack where an authorization code
  -- is intercepted from a redirect and replayed by somebody else.
  pkce_verifier text NOT NULL,

  created_at    timestamptz NOT NULL DEFAULT now(),
  -- Ten minutes is longer than any honest consent screen takes and short enough
  -- that a state leaked into a log or a referrer is stale before it is useful.
  expires_at    timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  -- Single use. A replayed callback must not be able to attach a second mailbox.
  consumed_at   timestamptz,

  CONSTRAINT oauth_states_hash_is_sha256 CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT oauth_states_expiry_is_short CHECK (expires_at <= created_at + interval '1 hour')
);

CREATE INDEX oauth_states_expiry_idx ON oauth_states (expires_at) WHERE consumed_at IS NULL;

-- Not tenant-readable at all: mr_app never selects from this table. The two
-- functions below are the only way in or out, both SECURITY DEFINER, so the
-- state hash and the PKCE verifier are never exposed to a query the application
-- could be tricked into shaping.
ALTER TABLE oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE oauth_states FORCE ROW LEVEL SECURITY;

--------------------------------------------------------------------------------
-- Begin a flow
--------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.begin_oauth_flow(
  p_state_hash    text,
  p_org_id        uuid,
  p_user_id       uuid,
  p_provider      public.email_provider,
  p_pkce_verifier text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
BEGIN
  -- The role check is here rather than only in the API. Connecting a mailbox
  -- grants this system the standing ability to send as the firm, and a
  -- permission that lives only in application code is open the day somebody adds
  -- a second route to it.
  IF NOT EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.org_id = p_org_id AND m.user_id = p_user_id AND m.role = 'owner'
  ) THEN
    RAISE EXCEPTION 'Only the firm owner may connect a sending mailbox.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Housekeeping on the way past, so an abandoned flow does not accumulate.
  DELETE FROM public.oauth_states WHERE expires_at < now() - interval '1 day';

  INSERT INTO public.oauth_states (state_hash, org_id, user_id, provider, pkce_verifier)
  VALUES (p_state_hash, p_org_id, p_user_id, p_provider, p_pkce_verifier)
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

--------------------------------------------------------------------------------
-- Complete a flow
--------------------------------------------------------------------------------
-- One statement, so the check and the consumption cannot be separated. Two
-- callbacks arriving together - a double-clicked redirect, a retrying proxy -
-- must not both succeed, and a `SELECT` followed by an `UPDATE` is exactly the
-- race where they would.

CREATE OR REPLACE FUNCTION app.consume_oauth_state(p_state_hash text)
RETURNS TABLE (org_id uuid, user_id uuid, provider public.email_provider, pkce_verifier text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.oauth_states
     SET consumed_at = now()
   WHERE state_hash = p_state_hash
     AND consumed_at IS NULL
     AND expires_at > now()
  RETURNING org_id, user_id, provider, pkce_verifier;
$$;

COMMENT ON FUNCTION app.consume_oauth_state(text) IS
  'Redeem a state exactly once. Returns no rows for an unknown, expired or already-used state - the callback treats all three identically.';

REVOKE ALL ON FUNCTION app.begin_oauth_flow(text, uuid, uuid, public.email_provider, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.consume_oauth_state(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.begin_oauth_flow(text, uuid, uuid, public.email_provider, text) TO mr_app;
GRANT EXECUTE ON FUNCTION app.consume_oauth_state(text) TO mr_app;

--------------------------------------------------------------------------------
-- Resolving a caller to a firm
--------------------------------------------------------------------------------
-- The tenant is looked up, never read from a token claim. A tenant id the client
-- can put in a JWT is a tenant id the client can choose, and the entire isolation
-- model rests on this value being one we found rather than one we were handed.

CREATE OR REPLACE FUNCTION app.resolve_membership(p_auth_subject text)
RETURNS TABLE (user_id uuid, org_id uuid, role public.membership_role, email text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.id, m.org_id, m.role, u.email
  FROM public.users u
  JOIN public.memberships m ON m.user_id = u.id
  WHERE u.auth_subject = p_auth_subject
  -- A user in more than one firm gets the earliest membership until the API
  -- takes an explicit org parameter. Deterministic beats arbitrary: silently
  -- varying which firm a request lands in would be the worst possible bug here.
  ORDER BY m.created_at
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION app.resolve_membership(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_membership(text) TO mr_app;

--------------------------------------------------------------------------------
-- Retention
--------------------------------------------------------------------------------

INSERT INTO retention_policies (dataset, retention_days, rationale_tr) VALUES
  ('oauth_states', 1,
   'OAuth el sıkışma kayıtları 1 gün. Kişisel veri içermez; tek kullanımlık ve 10 dakikada geçersiz olur.')
ON CONFLICT (dataset) DO NOTHING;
