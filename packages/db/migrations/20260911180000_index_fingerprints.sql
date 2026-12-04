-- How often we may look is decided by what looking costs.
--
-- Until now every poll of an index page downloaded the whole page. That price
-- is what forced the off-window probe down to once every four hours, and a
-- four-hour probe is a four-hour hole: an institution that publishes on a
-- Tuesday when it normally publishes on a Thursday is invisible to us for up to
-- four hours after it does.
--
-- The fix is not to poll harder. It is to make the question cheap enough to ask
-- often. A conditional request - `If-None-Match` / `If-Modified-Since` carrying
-- the validators the server itself gave us - is answered with `304 Not Modified`
-- and a few hundred bytes when nothing has changed. That is a lighter visit than
-- the one we were already making every four hours, so asking every hour leaves
-- us a quieter guest than before while cutting the hole from four hours to one.
--
-- This table holds what has to be remembered between polls: the validators to
-- send back, the hash for servers that offer no validators at all (the Gazette
-- returns `no-store`), and when this URL last actually changed.
--
-- That last column is not bookkeeping. `last_changed_at`, together with the
-- longest gap this URL has ever had, is the evidence behind "this source has
-- gone quiet" - and a source that goes quiet without erroring is the failure
-- mode that costs a firm a deadline. See `app.stalled_indexes` below.

CREATE TABLE index_fingerprints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES sources (id) ON DELETE CASCADE,

  -- The index page itself, not the documents behind it. One source may watch
  -- more than one list (announcements and decisions are different pages at most
  -- of these institutions), so the URL is part of the key rather than the source.
  url text NOT NULL,

  -- What the server gave us, sent back verbatim on the next request. Verbatim
  -- matters: a weak validator (`W/"abc"`) that we normalise into a strong one
  -- stops matching and every poll downloads the page again.
  etag text,
  last_modified text,

  -- For servers that offer neither. Costs a full download, but still saves the
  -- parse, the model calls and every write downstream of them.
  content_hash text,

  last_checked_at timestamptz NOT NULL DEFAULT now(),
  last_changed_at timestamptz NOT NULL DEFAULT now(),

  -- How the last check was answered, so the saving is provable rather than
  -- assumed: `not_modified` is the cheap path actually being taken.
  last_outcome text NOT NULL DEFAULT 'changed'
    CHECK (last_outcome IN ('changed', 'not_modified', 'same_hash', 'error')),

  -- Consecutive cheap answers. Read by the operator report: a source whose
  -- streak never breaks is either genuinely quiet or silently broken, and those
  -- two look identical from the outside until you compare against its history.
  unchanged_streak integer NOT NULL DEFAULT 0,

  -- The longest gap this URL has ever gone between changes, in hours. The
  -- baseline the silence check measures against: "quiet" only means something
  -- relative to how quiet this particular page normally gets.
  longest_quiet_hours integer NOT NULL DEFAULT 0,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT index_fingerprints_source_url_unique UNIQUE (source_id, url)
);

CREATE INDEX index_fingerprints_source_idx ON index_fingerprints (source_id);
CREATE INDEX index_fingerprints_quiet_idx ON index_fingerprints (last_changed_at);

COMMENT ON TABLE index_fingerprints IS
  'Kaynak liste sayfalarının değişim damgaları. Koşullu istek (304) ile yoklama '
  'maliyetini düşürür; düşen maliyet yoklama sıklığını artırmayı mümkün kılar.';

-- Global, not per tenant: these are institution pages, the same for everyone.
-- RLS on anyway, with no policy, so the app role cannot read it at all and the
-- audit does not have to carry an exception for a table without org_id.
ALTER TABLE index_fingerprints ENABLE ROW LEVEL SECURITY;
ALTER TABLE index_fingerprints FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- Recording a check
-- ---------------------------------------------------------------------------

-- One function rather than an upsert at each call site, because the three
-- interesting things here - did it change, how long has it been quiet, what is
-- the longest it has ever been quiet - all have to move together or the silence
-- check reads a number that was never true at any single moment.
CREATE OR REPLACE FUNCTION app.record_index_check(
  p_source_id uuid,
  p_url text,
  p_outcome text,
  p_etag text DEFAULT NULL,
  p_last_modified text DEFAULT NULL,
  p_content_hash text DEFAULT NULL,
  p_now timestamptz DEFAULT now()
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_changed boolean := p_outcome = 'changed';
  v_prev_changed timestamptz;
BEGIN
  SELECT last_changed_at INTO v_prev_changed
    FROM public.index_fingerprints
   WHERE source_id = p_source_id AND url = p_url;

  INSERT INTO public.index_fingerprints
    (source_id, url, etag, last_modified, content_hash,
     last_checked_at, last_changed_at, last_outcome, unchanged_streak)
  VALUES
    (p_source_id, p_url, p_etag, p_last_modified, p_content_hash,
     p_now, p_now, p_outcome, CASE WHEN v_changed THEN 0 ELSE 1 END)
  ON CONFLICT (source_id, url) DO UPDATE SET
    -- A 304 carries no new validators on some servers; keeping the old ones is
    -- the difference between a cheap next poll and a full download.
    etag = COALESCE(EXCLUDED.etag, public.index_fingerprints.etag),
    last_modified = COALESCE(EXCLUDED.last_modified, public.index_fingerprints.last_modified),
    content_hash = COALESCE(EXCLUDED.content_hash, public.index_fingerprints.content_hash),
    last_checked_at = p_now,
    last_changed_at = CASE WHEN v_changed THEN p_now ELSE public.index_fingerprints.last_changed_at END,
    last_outcome = p_outcome,
    unchanged_streak = CASE WHEN v_changed THEN 0 ELSE public.index_fingerprints.unchanged_streak + 1 END,
    -- Only a change closes a quiet period, so only a change can extend the
    -- record. Updating this while still quiet would let an ongoing outage raise
    -- its own alarm threshold until the alarm could never fire.
    longest_quiet_hours = CASE
      WHEN v_changed AND v_prev_changed IS NOT NULL THEN
        GREATEST(
          public.index_fingerprints.longest_quiet_hours,
          CEIL(EXTRACT(epoch FROM (p_now - v_prev_changed)) / 3600)::integer
        )
      ELSE public.index_fingerprints.longest_quiet_hours
    END,
    updated_at = p_now;
END;
$$;

COMMENT ON FUNCTION app.record_index_check(uuid, text, text, text, text, text, timestamptz) IS
  'Bir liste sayfası yoklamasının sonucunu kaydeder; değişiklik olduysa sessizlik '
  'sayacını sıfırlar ve o ana kadarki en uzun sessizliği günceller.';

GRANT EXECUTE ON FUNCTION app.record_index_check(uuid, text, text, text, text, text, timestamptz) TO mr_app;

-- ---------------------------------------------------------------------------
-- The miss detector
-- ---------------------------------------------------------------------------

-- `app.silent_sources` already asks "has this source produced documents". This
-- asks a narrower and earlier question: has the institution's own list page
-- stopped moving.
--
-- The two fail differently and both are needed. A parser that breaks produces no
-- documents while the page keeps changing - silent_sources catches that. A URL
-- that has quietly moved, or a section that was retired, produces a page that
-- never changes again while the parser stays perfectly healthy - only this
-- catches that, and from the outside it is indistinguishable from an institution
-- having a slow month. Which is exactly why the threshold is the page's own
-- history rather than a number we picked: two and a half times the longest quiet
-- spell this page has ever had, with a floor so a page with no history yet
-- cannot alarm on its first slow week.
CREATE OR REPLACE FUNCTION app.stalled_indexes(p_now timestamptz DEFAULT now())
RETURNS TABLE (
  source_id uuid,
  source_key text,
  url text,
  quiet_hours integer,
  longest_quiet_hours integer,
  unchanged_streak integer
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT
    f.source_id,
    s.key,
    f.url,
    FLOOR(EXTRACT(epoch FROM (p_now - f.last_changed_at)) / 3600)::integer,
    f.longest_quiet_hours,
    f.unchanged_streak
  FROM public.index_fingerprints f
  JOIN public.sources s ON s.id = f.source_id
  WHERE s.status = 'active'
    AND EXTRACT(epoch FROM (p_now - f.last_changed_at)) / 3600
        > GREATEST(f.longest_quiet_hours * 2.5, 72)
  ORDER BY (p_now - f.last_changed_at) DESC;
$$;

COMMENT ON FUNCTION app.stalled_indexes(timestamptz) IS
  'Liste sayfası, kendi geçmişindeki en uzun sessizliğin 2,5 katından uzun süredir '
  'değişmeyen aktif kaynaklar. Hatasız susan kaynağı yakalar.';

GRANT EXECUTE ON FUNCTION app.stalled_indexes(timestamptz) TO mr_app;
