-- A row that names a client or a draft names one of its own firm's.
--
-- Found 2026-09-13: fan-out read `recipients` with no org_id condition. The
-- worker runs on the owner connection, where row-level security does not apply,
-- and `withTenant` only sets a setting that connection ignores - so every firm's
-- investors were suggested for every firm's investor document. Nothing leaked
-- because no firm had clients yet; the query is fixed in the same commit.
--
-- The query was one missing line. What made the line load-bearing is that the
-- tables would accept its mistake: draft_recipients, delivery_items and
-- deliveries each carry an org_id and a recipient_id, and nothing required the
-- two to agree. Now the database does, so the next query that forgets is refused
-- here rather than trusted.
--
-- The single-column foreign keys stay: they are what ON DELETE RESTRICT hangs on,
-- and dropping them would buy nothing. Existing rows: none cross firms (checked
-- before writing this; the live database had no recipients and no drafts).

ALTER TABLE recipients ADD CONSTRAINT recipients_org_id_id_unique UNIQUE (org_id, id);
ALTER TABLE drafts     ADD CONSTRAINT drafts_org_id_id_unique     UNIQUE (org_id, id);

ALTER TABLE draft_recipients
  ADD CONSTRAINT draft_recipients_recipient_same_firm_fk
    FOREIGN KEY (org_id, recipient_id) REFERENCES recipients (org_id, id),
  ADD CONSTRAINT draft_recipients_draft_same_firm_fk
    FOREIGN KEY (org_id, draft_id) REFERENCES drafts (org_id, id) ON DELETE CASCADE;

ALTER TABLE delivery_items
  ADD CONSTRAINT delivery_items_recipient_same_firm_fk
    FOREIGN KEY (org_id, recipient_id) REFERENCES recipients (org_id, id),
  ADD CONSTRAINT delivery_items_draft_same_firm_fk
    FOREIGN KEY (org_id, draft_id) REFERENCES drafts (org_id, id) ON DELETE CASCADE;

ALTER TABLE deliveries
  ADD CONSTRAINT deliveries_recipient_same_firm_fk
    FOREIGN KEY (org_id, recipient_id) REFERENCES recipients (org_id, id);
