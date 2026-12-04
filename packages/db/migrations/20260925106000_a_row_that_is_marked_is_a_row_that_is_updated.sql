-- Soft delete needs UPDATE, and one table had only DELETE.
--
-- `watched_laws` was granted `SELECT, INSERT, DELETE` (20260914150000), which
-- was exactly right while unfollowing a law removed the row. It stopped being
-- right in the migration before this one: unfollowing now marks the row, and
-- following again revives it through `ON CONFLICT DO UPDATE`. Both are UPDATEs,
-- and mr_app had no such privilege.
--
-- Found by running the first-day suite against the live database rather than by
-- reading the grant, which is the whole reason that suite exists: every other
-- live test runs as the owner, where this would have passed.
--
-- The DELETE grant stays. `app.close_account` runs as the owner, but the
-- retention sweep and any future clean-up are cheaper to reason about if the
-- privilege matches what the table's rows are for - and removing it would be a
-- change nothing has asked for.

GRANT UPDATE ON watched_laws TO mr_app;

COMMENT ON COLUMN watched_laws.deleted_by_user_id IS
  'Takipten çıkaran kullanıcı. Satır silinmez; aynı kanun yeniden eklenirse bu alanla birlikte deleted_at da boşaltılır.';
