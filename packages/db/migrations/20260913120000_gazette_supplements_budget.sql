-- The Gazette gets the budget and the evening its supplements need.
--
-- Measured 2026-09-13. The Gazette pass read the first five relevant items of
-- the day's main issue and nothing else, ever:
--
--   - Supplementary issues ("mükerrer") have their own index at
--     /fihrist?tarih=…&mukerrer=N, announced at the foot of the day's index.
--     They were parsed as items, inherited the İLÂN section's "irrelevant" flag
--     and were dropped with the tender notices. On 31 December 2025 there were
--     six - the 2026 budget law, the import regime, dozens of communiqués.
--   - Items six onwards waited for the day's index to change, which after the
--     day it never does.
--
-- Both are fixed in the pass (supplements read from their own indexes, and an
-- index is not settled until every item on it is read - see
-- 20260913110000_index_unread_items.sql). What is fixed here is what the pass
-- is allowed to spend.
--
-- Budget: ten a day could not read a busy day even in principle. Fifteen-minute
-- polling in two windows is thirty-six index requests before a single item, so
-- in practice the budget was gone by seven in the morning and the evening
-- window - the one that exists for supplements - was never polled at all. At
-- half-hourly polling a quiet day now costs about thirty requests; a day with
-- supplements, eighty, and whatever it cannot finish is read in the days after.
-- Eighty requests, one every five seconds at the fastest, is not a load on the
-- Gazette's site; the ceiling is the politeness, and it is still one host, one
-- lease and the same identity.
--
-- The evening window runs to 23:00: supplements are published late, and one
-- published at half past ten was otherwise found the next morning at best - the
-- pass now takes one last look at yesterday's index after midnight for that.
-- Eleven window hours a day, under the contract's fourteen.

UPDATE sources
   SET daily_request_budget = 80,
       poll_interval_in_window_s = 1800,
       schedule_seed =
         '[{"daysOfWeek":[],"startHour":6,"endHour":11},{"daysOfWeek":[],"startHour":17,"endHour":23}]'::jsonb,
       notes_tr = notes_tr ||
         ' DÜZELTME 2026-09-13: mükerrer sayılar hiç okunmuyordu (ana fihristin sonundaki '
         '/fihrist?tarih=…&mukerrer=N bağlantıları kalem sanılıp İLÂN bölümüyle atılıyordu; '
         '31.12.2025''te 6 mükerrer vardı) ve günün ilk 5 kaleminden sonrası hiç okunmuyordu. '
         'Geçiş artık mükerrerleri kendi fihristlerinden okur, bitmeyen fihristi işaretleyip '
         'sonraki geçişlerde (7 güne kadar) tamamlar, gece yarısından sonra dünün fihristine '
         'bir kez daha bakar. Bütçe 10 → 80 (15 dk''lık yoklama + 10 bütçe sabah 7''de '
         'tükeniyordu, akşam penceresi hiç açılmıyordu); yoklama 30 dk; akşam penceresi 23''e.',
       updated_at = now()
 WHERE key = 'resmi-gazete';
