-- A correction to the note on 20260913170000, recorded where the keys live.
--
-- That migration said nothing required a delivery row's org_id and recipient_id
-- to agree. For inserts that was wrong: app.assert_delivery_is_permitted and
-- app.assert_delivery_row_is_permitted (20260908120000) already refused a
-- cross-firm delivery item or delivery, and they fire before any key is checked.
-- What the new keys add on those two tables is the update path, which the
-- triggers never covered. draft_recipients is the table that had no guard at
-- all, and the one fan-out wrote to.
--
-- Applied migrations are not edited, so the correction is a comment on each key.

COMMENT ON CONSTRAINT draft_recipients_recipient_same_firm_fk ON draft_recipients IS
  'The only guard on this table against naming another firm''s client (fan-out did, until 2026-09-13).';
COMMENT ON CONSTRAINT delivery_items_recipient_same_firm_fk ON delivery_items IS
  'Inserts were already refused by app.assert_delivery_is_permitted; this key also covers updates.';
COMMENT ON CONSTRAINT delivery_items_draft_same_firm_fk ON delivery_items IS
  'Inserts were already refused by app.assert_delivery_is_permitted; this key also covers updates.';
COMMENT ON CONSTRAINT deliveries_recipient_same_firm_fk ON deliveries IS
  'Inserts were already refused by app.assert_delivery_row_is_permitted; this key also covers updates.';
