-- Two indexes another one already covers.
--
-- Each is the leading column of a wider index on the same table, so every
-- lookup it could serve - including the foreign key's - the wider one serves
-- too, and it is one more structure for every insert to keep up to date. Found
-- by an outside review on 2026-10-06 and confirmed against pg_index:
--
--   legislation_updates_source_idx (source_id)
--       covered by legislation_updates_source_observed_idx (source_id, observed_at)
--
--   index_fingerprints_source_idx (source_id)
--       covered by index_fingerprints_source_url_unique (source_id, url)
--
-- The single-column foreign keys that sit beside the same-firm composite ones
-- (deliveries, delivery_items, draft_recipients, drafts) were raised in the same
-- review and are kept: they carry the ON DELETE action, the composite ones
-- carry tenant integrity, and the 19 foreign keys without an index are already
-- reviewed one by one in db:audit's ACCEPTED list.

DROP INDEX legislation_updates_source_idx;
DROP INDEX index_fingerprints_source_idx;
