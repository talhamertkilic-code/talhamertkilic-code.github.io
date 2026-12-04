-- The Anayasa Mahkemesi's norm review decisions go live, through its own API.
--
-- ---------------------------------------------------------------------------
-- Why this is on the structured channel after being filed under browser
-- ---------------------------------------------------------------------------
--
-- The decision pages are an application shell - measured, 98 characters of text
-- from a plain fetch - which is what put this source on the browser channel.
-- Pointing the browser at it is how the better route was found: the application
-- reads everything from `POST /api/core/public/search`, and that endpoint answers
-- a plain request with no cookie and no script. The contract ranks a structured
-- endpoint above a browser, so the browser is not used.
--
-- The ranking turned out to be about more than cost. Loading one decision page,
-- the application itself fired its detail search three times plus a string of
-- lookups, and the server answered `429 Too Many Requests` (nginx) on that same
-- page load. The browser channel would have had us rate limited by the
-- Constitutional Court's database on the first page it opened. One request at a
-- time, five seconds apart, is quieter than the Court's own front end.
--
-- Only `search` is called. The same front end calls `/uye` and `/kullanici`,
-- which return lists of named people; this adapter has no use for them and does
-- not touch them.
--
-- ---------------------------------------------------------------------------
-- Budget and rhythm
-- ---------------------------------------------------------------------------
--
-- A pass is one list request plus one request per decision not already stored,
-- and norm review decisions are published a handful of times a week. So the
-- budget is small on purpose - 30 - and the interval is two hours. A host that
-- has already shown it rate limits is not one to discover the limit on.
--
-- Publication times come back to the minute (`yayinTarihi`
-- "2026-09-11T10:23:05"), which is better evidence for the window learner than
-- the date-only lists most sources give. The seed is the working day; the
-- learner narrows it from what it observes.

UPDATE sources
   SET status = 'active',
       channel = 'structured',
       schedule_seed = '[{"daysOfWeek":[1,2,3,4,5],"startHour":8,"endHour":20}]'::jsonb,
       poll_interval_in_window_s = 7200,
       poll_interval_off_window_s = 14400,
       daily_request_budget = 30,
       notes_tr = notes_tr ||
         ' AÇILDI 2026-09-12 (YAPISAL — API): karar sayfaları uygulama kabuğu ama '
         'uygulama her şeyi POST /api/core/public/search ucundan okuyor ve bu uç '
         'çerezsiz düz istekle çalışıyor. TARAYICI KULLANILMAZ: tek bir karar '
         'sayfasını açarken uygulama birkaç saniyede ~10 çağrı yaptı ve sunucu '
         '429 Too Many Requests döndü — tarayıcı kanalı ilk sayfada sınırlanırdı. '
         'Liste: {kararTipi, sort: yayinTarihi, order: desc}. Detay: {id, size: 1} → '
         'icerik alanı tam karar metni. Mahkemenin editörü kelimeleri bitişik '
         'span''lere bölüyor ("sür</span><span>ül</span><span>erek"); inline '
         'etiketler boşluksuz silinmezse alıntı doğrulaması doğru özetleri reddeder. '
         'SADECE /search çağrılır; /uye ve /kullanici isim listesi döndürür, '
         'kullanılmaz.',
       updated_at = now()
 WHERE key = 'aym-kararlar';

INSERT INTO org_sources (org_id, source_id)
SELECT o.id, s.id FROM organizations o CROSS JOIN sources s WHERE s.key = 'aym-kararlar'
ON CONFLICT (org_id, source_id) DO NOTHING;
