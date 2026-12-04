-- TCMB goes live on the browser channel.
--
-- The first source to use it, and the contract's order was followed before
-- reaching for it: no e-bulletin, no structured endpoint. Measured twice - the
-- server sends a menu where the list should be, and `/Duyurular/Basin` carries
-- no list in its HTML either - and then rendered, where forty-one announcements
-- appear.
--
-- ---------------------------------------------------------------------------
-- Why the budget and the interval are what they are
-- ---------------------------------------------------------------------------
--
-- A render is not a request. Measured 2026-09-12: one load of the press page
-- made twelve requests with images, fonts, stylesheets, media and analytics
-- refused before they left - and around fifty without that blocking. Those
-- twelve are charged to the domain (app.charge_domain_requests), so the ledger
-- says what the institution actually served.
--
-- That sets the arithmetic. At a budget of 150, twelve requests a render and a
-- share of 0.4 reserved for the off-window probe, this gets roughly seven passes
-- inside its window and four probes outside it. Fewer than the hourly polling
-- the cheap sources get, and correct: the channel that costs more polls less.
--
-- Only the list needs the browser. Each row links to the announcement's own PDF,
-- which is a plain fetch - so a pass is one render plus a handful of ordinary
-- requests, not twelve requests per item. Following items through the browser
-- would have made a single pass a hundred and fifty requests against a central
-- bank.
--
-- The window is wide because TCMB publishes to its own calendar: rate decisions
-- land at two in the afternoon on announced days, but a reserve requirement
-- notice or an FX circular can appear any working hour, and one of these
-- arriving late is a company's treasury acting on yesterday's rules.

UPDATE sources
   SET status = 'active',
       channel = 'browser',
       schedule_seed = '[{"daysOfWeek":[1,2,3,4,5],"startHour":8,"endHour":20}]'::jsonb,
       -- Roughly two hours between passes at twelve requests each.
       poll_interval_in_window_s = 7200,
       poll_interval_off_window_s = 10800,
       daily_request_budget = 150,
       off_window_budget_share = 0.4,
       notes_tr = notes_tr ||
         ' AÇILDI 2026-09-12 (TARAYICI KANALI): /Duyurular/Basin listesi ancak '
         'script çalıştıktan sonra oluşuyor; ÖLÇÜLDÜ, sunucu HTML''inde liste yok. '
         'Render başına 12 alt istek (engelleme olmasa ~50) ve bunlar domain '
         'bütçesine işleniyor — bu yüzden bütçe 150, tur arası 2 saat. '
         'Satırlardaki PDF bağlantısı düz istekle çekilir, yani SADECE LİSTE '
         'tarayıcı ister. PDF URL''indeki CACHEID uçucudur ve atılır; MOD=AJPERES '
         'gereklidir (ölçüldü: onsuz 404). Duyuru numarası başlık sonundaki '
         '(2026-39) parantezinden alınır.',
       updated_at = now()
 WHERE key = 'tcmb';

INSERT INTO org_sources (org_id, source_id)
SELECT o.id, s.id FROM organizations o CROSS JOIN sources s WHERE s.key = 'tcmb'
ON CONFLICT (org_id, source_id) DO NOTHING;
