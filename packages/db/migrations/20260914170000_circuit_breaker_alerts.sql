-- The circuit breaker says so.
--
-- CLAUDE.md has always said that a domain the breaker freezes for a day raises
-- an alarm. It did not. `app.release_domain_lease` set `circuit_open_until` and
-- nothing else, and every pass after that met a politeness refusal, which the
-- crawl handler rightly treats as the system working. So a site that went down
-- or began refusing us - five failed requests in a row - went quiet for a day
-- at a time, and the first anyone heard of it was the silence check, three of
-- the source's usual gaps later: days, for most of the catalogue. Found
-- 2026-09-14, when asked whether a failure to fetch would reach the operator's
-- phone.
--
-- Now the moment the circuit opens raises a p2, one per domain, naming the
-- sources that live there and what the host last answered; a request that
-- succeeds again closes it, and the operator is told it is over. p2 and not p1:
-- nothing is lost yet - every source reads back over its horizon when the host
-- returns, the Gazette a week - and the Gazette's own pass raises a p1 when both
-- of its routes fail.
--
-- In the function rather than in the worker, because every lease is released
-- through it: an alert that lived in one caller would be skipped by the next.

CREATE OR REPLACE FUNCTION app.release_domain_lease(
  p_domain          text,
  p_succeeded       boolean,
  p_retry_after     interval DEFAULT NULL,
  p_failure_limit   integer DEFAULT 5,
  p_circuit_pause   interval DEFAULT interval '24 hours',
  -- Set when the host explicitly asked us to slow down (429/503). Distinct from
  -- an ordinary failure: a timeout says the route is unwell, a 429 says we are
  -- the problem, and only the second should change how we behave for the day.
  p_rate_limited    boolean DEFAULT false
) RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_failures   integer;
  v_open_until timestamptz;
  v_sources    text;
  v_last       text;
BEGIN
  -- The state before this release: whether the circuit is opening now, or was
  -- open already, is a difference between two rows the UPDATE cannot return.
  SELECT consecutive_failures, circuit_open_until
    INTO v_failures, v_open_until
    FROM public.domain_leases
   WHERE domain = p_domain
     FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE public.domain_leases
     SET leased_by            = NULL,
         leased_at            = NULL,
         lease_expires_at     = NULL,
         consecutive_failures = CASE WHEN p_succeeded THEN 0 ELSE consecutive_failures + 1 END,
         next_allowed_at      = greatest(next_allowed_at, now() + coalesce(p_retry_after, interval '0')),
         delay_multiplier     = CASE
           WHEN p_rate_limited THEN least(8.0, delay_multiplier * 2)
           ELSE delay_multiplier
         END,
         circuit_open_until   = CASE
           WHEN NOT p_succeeded AND consecutive_failures + 1 >= p_failure_limit
             THEN now() + p_circuit_pause
           WHEN p_succeeded THEN NULL
           ELSE circuit_open_until
         END
   WHERE domain = p_domain;

  -- Opened by this failure, from closed. An open circuit is already known
  -- about; a request that was in flight when it opened changes nothing.
  IF NOT p_succeeded
     AND v_failures + 1 >= p_failure_limit
     AND (v_open_until IS NULL OR v_open_until <= now()) THEN
    SELECT string_agg(name_tr, ', ' ORDER BY name_tr)
      INTO v_sources
      FROM public.sources
     WHERE domain = p_domain AND status = 'active';

    -- What the host said last, in the words the operator reads at 3am.
    SELECT CASE fa.failure_kind
             WHEN 'timeout'         THEN 'zaman aşımı'
             WHEN 'connection'      THEN 'bağlantı kurulamadı'
             WHEN 'rate_limited'    THEN 'yavaşlamamız istendi (429/503)'
             WHEN 'forbidden'       THEN 'erişim reddedildi (403)'
             WHEN 'not_found'       THEN 'sayfa bulunamadı (404)'
             WHEN 'server_error'    THEN 'kurum sunucusu hata veriyor (5xx)'
             WHEN 'empty_parse'     THEN 'sayfa geldi ama içeriği okunamadı (yapı değişmiş ya da engelleme sayfası)'
             WHEN 'too_large'       THEN 'yanıt izin verilen boyutu aştı'
             WHEN 'blocked_address' THEN 'iç ağ adresine yönlendirildi'
             ELSE coalesce('HTTP ' || fa.http_status::text, 'bilinmiyor')
           END
      INTO v_last
      FROM public.fetch_attempts fa
     WHERE fa.domain = p_domain
     ORDER BY fa.attempted_at DESC
     LIMIT 1;

    PERFORM app.raise_alert(
      'circuit:' || p_domain,
      'p2'::public.alert_severity,
      coalesce(v_sources, p_domain) || ' (' || p_domain || '): art arda ' || (v_failures + 1)::text
        || ' istek başarısız oldu, son hata: ' || coalesce(v_last, 'bilinmiyor') || '. Siteye '
        || round(extract(epoch FROM p_circuit_pause) / 3600)::text
        || ' saat istek atılmayacak, sonra kendiliğinden yeniden denenecek; bu arada yayımlananlar '
        || 'geriye dönük okunur. Kurumun sitesi elle kontrol edilmeli.'
    );
  END IF;

  -- The host answers again. Only after failures, so the common path - a
  -- success after a success - costs no second statement.
  IF p_succeeded AND v_failures > 0 THEN
    UPDATE public.operator_alerts
       SET status = 'resolved',
           resolved_at = now(),
           resolution_note_tr = 'Site yeniden cevap veriyor; devre kapandı, otomatik kapatıldı.'
     WHERE dedupe_key = 'circuit:' || p_domain
       AND status <> 'resolved';
  END IF;
END;
$$;

COMMENT ON FUNCTION app.release_domain_lease(text, boolean, interval, integer, interval, boolean) IS
  'Release a politeness lease. After p_failure_limit failures in a row the domain is frozen for p_circuit_pause and an operator alert (circuit:<domain>) is raised; the next success closes both.';
