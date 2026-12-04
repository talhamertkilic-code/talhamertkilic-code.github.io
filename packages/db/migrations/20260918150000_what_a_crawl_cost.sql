-- What a crawl cost.
--
-- Every pass already computes it - `costUsd` is in the log line the worker
-- writes when a crawl finishes - and then it is thrown away. Which means the
-- only record of what the summariser spends is in a log nobody reads, and the
-- first time anybody notices is the invoice.
--
-- That is what happened on 2026-09-18: one pass over a single SPK bulletin cost
-- $0.87, an evening of catching up on nine days of backlog came to $20, and
-- nothing in the product could have said so. The number existed the whole time.
--
-- Stored on the run it belongs to, so "which source is expensive" and "what did
-- today cost" are both one query, and surfaced in the morning report beside the
-- request and document counts - where a number that doubles is visible the day
-- it doubles rather than at the end of the month.

ALTER TABLE crawl_runs
  ADD COLUMN cost_usd numeric(10, 4);

COMMENT ON COLUMN crawl_runs.cost_usd IS
  'Bu taramanın yapay zekâ maliyeti (USD). Özetleme ve sınıflandırma çağrılarının toplamı; sıfır, model hiç çağrılmadı demektir.';

-- Reading "what did today cost" should not mean scanning every run ever made.
CREATE INDEX crawl_runs_cost_by_day_idx
  ON crawl_runs (started_at DESC)
  WHERE cost_usd IS NOT NULL;
