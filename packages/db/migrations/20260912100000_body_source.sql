-- Where a document's text came from, and why a lawyer has to be told.
--
-- Until now `documents.body_text` had one meaning: the text the institution
-- published, extracted. Everything downstream leans on that. The summariser
-- reads it, and every claim in a summary is verified by finding a verbatim quote
-- inside it - which is what lets the panel show a passage and say "this is what
-- the institution wrote".
--
-- Transcribing a scanned decision breaks that equivalence. The text becomes our
-- machine reading of a picture of the institution's words. It is good enough to
-- summarise from and far better than the alternative, which is a source that is
-- open and produces nothing readable. But a quote lifted from it is a quote from
-- our transcription, and presenting it as the institution's own sentence without
-- saying so would be the most damaging thing this product could do quietly.
--
-- So the distinction is a column rather than a convention. A convention is
-- something the next person does not know about.

CREATE TYPE document_body_source AS ENUM ('published', 'ocr');

COMMENT ON TYPE document_body_source IS
  'published: kurumun yayımladığı metinden çıkarıldı. '
  'ocr: taranmış görüntüden makineyle okundu — alıntılar bizim okumamızdır.';
