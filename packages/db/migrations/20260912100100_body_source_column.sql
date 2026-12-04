-- The column that carries `document_body_source`.
--
-- Separate file because a type created in one migration cannot be used later in
-- the same one: each migration is parsed as a single batch and the type does not
-- exist yet while the following statement is being parsed. Measured, and written
-- down in CLAUDE.md.

ALTER TABLE documents
  ADD COLUMN body_source document_body_source NOT NULL DEFAULT 'published';

COMMENT ON COLUMN documents.body_source IS
  'Gövdenin kaynağı. ocr ise metin taranmış görüntüden makineyle okunmuştur ve '
  'özet alıntıları kurumun cümlesi değil, bizim okumamızdır — ekranda böyle '
  'gösterilmelidir.';

-- Existing rows are all extracted from published text, which is what the default
-- says. Backfilling is not needed and would be wrong to guess at.

-- Read by the panel next to every quote, so it is worth an index only where it
-- changes a query plan - it does not. Almost every document is 'published' and
-- the column is read per row, never filtered on across the table.
