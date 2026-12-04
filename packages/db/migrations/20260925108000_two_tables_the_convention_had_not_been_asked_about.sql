-- Two tenant tables the deletion convention had no entry for.
--
-- The check that found them is the one 20260925104000 promised and did not
-- deliver: the catalogue existed, `npm run db:audit` did not read it. It does
-- now, and its first run named `draft_recipients` and `draft_revisions` - two
-- tables carrying `org_id` that were simply never considered.
--
-- That is the list working as intended rather than a defect in it. The point of
-- an entry is that somebody has to write the sentence; the cheap path is adding
-- a `deleted_at` column, and the expensive one is saying out loud why a table
-- never loses rows. Both of these are the second kind.

INSERT INTO deletion_conventions (table_name, marker_column, actor_column, rationale_tr) VALUES
  ('draft_recipients', 'selection', 'decided_by_user_id',
   'Satır silinmez: hukukçunun listeden çıkardığı alıcı selection = removed_by_lawyer olarak durur. Onay, alıcı listesini de kapsar (kırmızı çizgi #2) ve onay anındaki listenin ne olduğu sonradan sorulur — silinen bir satır bu soruyu cevapsız bırakırdı.'),
  ('draft_revisions', NULL, NULL,
   'Düzenleme geçmişi yalnızca eklenir. Hangi metnin kim tarafından ne zaman değiştirildiği, onaylanan metnin nasıl oluştuğunun kaydıdır; silinebilen bir sürüm geçmişi sürüm geçmişi değildir. Taslak silindiğinde satırlar onunla birlikte gider (ON DELETE CASCADE).')
ON CONFLICT (table_name) DO NOTHING;
