-- One release_domain_lease, not two.
--
-- 20260918170000 taught a circuit breaker to allow one probe through, and
-- taught the wrong function to close it: the body it replaced was copied from
-- an old migration, signature and all, so what it actually created was a second
-- function beside the live one - app.release_domain_lease(text, text, boolean,
-- interval, integer) next to the real (text, boolean, interval, integer,
-- interval, boolean). Nothing called the new one. The probe went out, the
-- institution answered, and the freeze stayed exactly where it was.
--
-- Caught by the live test, which calls what the worker calls. An overload that
-- nobody calls is worse than a missing function: the migration reads as though
-- the rule changed, and the rule did not.
--
-- The dead twin goes, and the real one learns the two new columns.

DROP FUNCTION IF EXISTS app.release_domain_lease(text, text, boolean, interval, integer);

CREATE OR REPLACE FUNCTION app.release_domain_lease(p_domain text, p_succeeded boolean, p_retry_after interval DEFAULT NULL::interval, p_failure_limit integer DEFAULT 5, p_circuit_pause interval DEFAULT '24:00:00'::interval, p_rate_limited boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
         END,
         -- The half-open probe (20260918170000). A success is the answer the
         -- probe went out to get, so it closes the freeze and forgets the
         -- knocking; a failure leaves the schedule where acquire_domain_lease
         -- put it, which is further out each time.
         circuit_probe_at     = CASE WHEN p_succeeded THEN NULL ELSE circuit_probe_at END,
         circuit_probes       = CASE WHEN p_succeeded THEN 0 ELSE circuit_probes END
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
$function$
;
