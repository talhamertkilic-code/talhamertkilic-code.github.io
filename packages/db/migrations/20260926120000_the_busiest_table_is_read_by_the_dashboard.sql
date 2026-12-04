-- Two indexes on the table that grows fastest, before it is big enough to hurt.
--
-- `fetch_attempts` takes one row per HTTP request we make - it is the answer to
-- "what did you ask our servers for, and when", which CLAUDE.md promises an
-- institution we can produce - and its retention is a year. At today's paused
-- rate that is 29,000 rows; crawling all 26 sources in their windows it is
-- somewhere between 180,000 and 700,000.
--
-- Two queries read it constantly, and both are the operator's, which is to say
-- both run whether or not anybody is looking:
--
--   SELECT count(*) WHERE attempted_at > now() - interval '24 hours'
--   SELECT max(attempted_at) WHERE source_id = <each of 26 sources>
--
-- Measured 2026-09-26 on 979 rows: 4.2 ms and 7.8 ms, both sequential scans of
-- the whole table (1,841 scans, 835,409 tuples read). At 979 rows a sequential
-- scan is the right plan and the planner is not wrong to choose it. At 700,000
-- it is the same plan and a hundred times the work, and the silence check that
-- runs it every ten minutes is the thing that tells us a source has gone quiet -
-- so it is the last query that should get slower as the crawl gets busier.
--
-- The composite replaces the plain `(source_id)` index rather than joining it:
-- it answers everything the old one did, still covers the foreign key so
-- `db:audit` stays quiet, and turns the per-source max() from "read every
-- attempt this source ever made" into reading one index entry.

CREATE INDEX fetch_attempts_time_idx ON fetch_attempts (attempted_at DESC);

CREATE INDEX fetch_attempts_source_time_idx ON fetch_attempts (source_id, attempted_at DESC);

DROP INDEX fetch_attempts_source_idx;

COMMENT ON INDEX fetch_attempts_time_idx IS
  'Son 24 saatte kaç istek, kaçı başarısız — operatör paneli ve sessizlik kontrolü bunu on dakikada bir sorar.';

COMMENT ON INDEX fetch_attempts_source_time_idx IS
  'Kaynak başına son deneme zamanı. Yabancı anahtarı da karşılar; yerini aldığı fetch_attempts_source_idx yalnızca source_id taşıyordu ve max(attempted_at) için o kaynağın bütün geçmişini okutuyordu.';
