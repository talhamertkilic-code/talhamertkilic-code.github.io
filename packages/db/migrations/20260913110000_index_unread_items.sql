-- An index is not settled until every item on it has been dealt with.
--
-- Measured 2026-09-13, and it was the failure this whole layer exists to
-- prevent. The index fingerprint is recorded the moment a list is read - before
-- any of its items are. A pass is capped (three items for an institution's
-- list, five for the Gazette), so a list that brings six new items gets three
-- read, and the next poll finds the same hash and stops: the other three wait
-- until the list changes again, and on a quiet list that can be never. The
-- off-window probe made it certain rather than possible - it reads one item "and
-- the next in-window pass takes the rest", except that the next pass saw an
-- unchanged list and took nothing.
--
-- On the Gazette it was worse, because each day is its own index. Items six
-- onwards of a busy issue were simply never read, and the next day's pass reads
-- the next day's index.
--
-- The rule now: a pass that leaves anything on an index unread - the cap, a
-- refused lease, a request that failed, a classifier that errored, a pass that
-- crashed half way - leaves this flag set, and the next pass reads that index in
-- full whatever its fingerprint says. The flag is set as soon as a list with new
-- items is read and cleared only when the pass finishes all of them, so a crash
-- in between errs on the side of reading again.

ALTER TABLE index_fingerprints
  ADD COLUMN unread_items boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN index_fingerprints.unread_items IS
  'Son geçiş bu listede okunmamış kalem bıraktı (geçiş sınırı, reddedilen kiralama, '
  'başarısız istek ya da yarıda kalan geçiş). Doğruysa bir sonraki geçiş listeyi '
  'parmak izine bakmadan baştan okur; tüm kalemler bitince temizlenir.';

-- The Gazette's backlog is read from here: an issue from an earlier day, or a
-- supplementary issue, that still has unread items.
CREATE INDEX index_fingerprints_unread_idx ON index_fingerprints (source_id)
  WHERE unread_items;

-- ---------------------------------------------------------------------------
-- How many times an item has failed, from the ledger we already keep
-- ---------------------------------------------------------------------------
--
-- Reading an index again is cheap; retrying an item that will never open is
-- not - one request to the institution on every pass, for ever. The retry rule
-- (three "not there" answers, or twelve failures of any kind, in a fortnight)
-- counts what `fetch_attempts` already records for the item's URL, so it needs
-- no bookkeeping of its own. This index is what makes that count cheap.
CREATE INDEX fetch_attempts_url_time_idx ON fetch_attempts (url, attempted_at);

-- ---------------------------------------------------------------------------
-- "Have we stored this item?" is asked of every item on every full read
-- ---------------------------------------------------------------------------
--
-- By URL, before any request, which is what keeps a repeat poll from being a
-- repeat download. It had no index: every lookup read the whole documents
-- table. With unread lists now read in full until they are finished, the
-- question is asked more often, so it gets one. `text_pattern_ops` serves both
-- the exact match and the prefix match that finds a split bulletin's parts
-- (`…/bulten.pdf#karar-1`).
CREATE INDEX documents_source_url_idx ON documents (source_url text_pattern_ops);
