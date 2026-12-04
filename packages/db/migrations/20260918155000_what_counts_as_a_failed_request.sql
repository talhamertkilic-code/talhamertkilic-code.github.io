-- What counts as a failed request.
--
-- Three answers were in use and they disagreed, which is how six healthy
-- sources came to be reported as broken while the one genuinely broken source
-- sat underneath them unnoticed.
--
--   - A 404 on /robots.txt means the site has no robots file. That is the
--     normal answer for most institutions, the crawler records it as `absent`,
--     and absence is never read as permission. It is not a fault.
--   - `empty_parse` on /robots.txt means the body was not a robots file at all:
--     kvkk.gov.tr returns its own home page and rekabet.gov.tr an HTML error
--     page (measured 2026-09-09). Also `absent`, also not a fault.
--   - `empty_parse` on a *content* URL is a different thing and stays a fault.
--     A WAF challenge and a maintenance page both answer 200 and parse to
--     nothing, and a crawler that reads that as success keeps hammering the
--     site that is blocking it - the likeliest road to a ban.
--
-- One function, so the report, the operations view and whatever gets written
-- next cannot drift apart again.

CREATE OR REPLACE FUNCTION app.attempt_is_failure(
  p_url          text,
  p_http_status  integer,
  p_failure_kind text
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    -- Asking for a robots file is not fetching a source. Whatever comes back -
    -- 404, 200 with a home page, nothing at all - the answer is recorded and
    -- obeyed, and none of it says whether the institution's data is reachable.
    WHEN p_url LIKE '%/robots.txt' THEN false
    WHEN p_http_status >= 400 THEN true
    WHEN p_failure_kind IS NULL THEN false
    ELSE true
  END;
$$;

COMMENT ON FUNCTION app.attempt_is_failure(text, integer, text) IS
  'Bu istek bir arıza mı? robots.txt istekleri asla arıza değildir: dosyanın yokluğu normaldir ve zaten absent olarak kaydedilir. İçerik adresinde boş ayrıştırma ise arızadır — WAF sayfası da bakım sayfası da 200 döner.';

REVOKE ALL ON FUNCTION app.attempt_is_failure(text, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.attempt_is_failure(text, integer, text) TO mr_app;
