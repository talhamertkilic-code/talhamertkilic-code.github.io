-- A browser page load is not one request, and the ledger has to say so.
--
-- `app.acquire_domain_lease` charges the domain one request, which is exactly
-- right for a plain fetch: it makes one. A headless browser does not. Measured
-- 2026-09-12 against tcmb.gov.tr, one render of the press announcements page
-- made twelve requests even with images, fonts, stylesheets, media and analytics
-- refused before they left - and around fifty without that blocking.
--
-- Charging one for twelve would make the politeness ledger a fiction on exactly
-- the hosts there is most reason to be careful with. Worse, it would make it a
-- *comfortable* fiction: the daily budget would look healthy while the
-- institution saw four times the traffic we believed we were sending, and the
-- first sign of a problem would be a block.
--
-- So the render reports what it actually spent and the difference is charged
-- here. The consequence is deliberate and correct: the channel that costs more
-- polls less. A browser source with a budget of 120 and a render costing a dozen
-- requests gets roughly ten passes a day, not twenty-four, and that is the true
-- price of a list that only exists after scripts run.

CREATE OR REPLACE FUNCTION app.charge_domain_requests(
  p_domain text,
  p_extra integer,
  p_now timestamptz DEFAULT now()
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_today date := (p_now AT TIME ZONE 'Europe/Istanbul')::date;
BEGIN
  -- Nothing to do, and never a negative: a caller that miscounts must not be
  -- able to hand the domain free requests.
  IF p_extra IS NULL OR p_extra <= 0 THEN
    RETURN;
  END IF;

  UPDATE public.domain_leases
     SET requests_today = CASE
           -- The counter resets with the Istanbul day. If the lease row was last
           -- touched yesterday, the acquire that preceded this call already set
           -- it to 1, so the reset case cannot arise here - but writing it out
           -- costs nothing and means this function is correct on its own rather
           -- than only in the order it happens to be called.
           WHEN budget_date < v_today THEN p_extra
           ELSE requests_today + p_extra
         END,
         budget_date = v_today
   WHERE domain = p_domain;
END;
$$;

COMMENT ON FUNCTION app.charge_domain_requests(text, integer, timestamptz) IS
  'Bir sayfa yüklemesinin kiralamanın saydığı tek istekten fazlasını günlük '
  'bütçeye işler. Tarayıcı kanalı için: bir render onlarca istek eder ve defter '
  'bunu göstermezse bütçe sağlıklı görünürken kurum kat kat trafik görür.';

GRANT EXECUTE ON FUNCTION app.charge_domain_requests(text, integer, timestamptz) TO mr_app;
