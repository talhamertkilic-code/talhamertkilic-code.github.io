-- Whether a calendar subscription address still names a firm.
--
-- app.calendar_feed_items answers an unknown address and a firm with no dates
-- the same way: no rows. For a calendar app that is the wrong answer to a
-- replaced address - the subscription would go quietly empty, and the colleague
-- whose Outlook it is would see their deadlines vanish without being told why.
-- An address that names no firm is answered 404 instead, which a calendar app
-- shows as a sync error. The token is 32 random bytes, so saying "unknown" tells
-- a guesser nothing they could use.

CREATE FUNCTION app.calendar_feed_known(p_token_hash text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.calendar_feeds WHERE token_hash = p_token_hash);
$$;

REVOKE ALL ON FUNCTION app.calendar_feed_known(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.calendar_feed_known(text) TO mr_app;
