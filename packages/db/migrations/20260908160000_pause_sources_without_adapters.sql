-- The catalogue has been claiming we can fetch 23 institutions. We can fetch one.
--
-- `status = 'active'` is what the scheduler reads, so all 23 were being enqueued
-- every five minutes into a queue whose handler can only dispatch Resmî Gazete.
-- Measured before this migration: 46 messages had already piled up, growing by
-- 23 every five minutes - about 6,600 a day - each destined to fail, exhaust its
-- retries, dead-letter and raise an alert. An alert channel that produces
-- thousands of identical failures is one that gets muted, and then the real
-- alarm is missed too.
--
-- `paused` already means exactly this: temporarily off, settings intact,
-- nothing lost. Using it makes the catalogue honest about what the system can
-- actually do, and un-pausing is the last line of the commit that adds an
-- adapter - which is a better prompt than a wiki page.

UPDATE sources
   SET status = 'paused',
       notes_tr = coalesce(notes_tr || ' ', '') ||
                  '[Adaptör henüz yazılmadı: kaynak duraklatıldı. Adaptör eklendiğinde status=active yapılacak.]'
 WHERE key <> 'resmi-gazete'
   AND status = 'active';

-- Drain what the scheduler already queued. These jobs name sources that are now
-- paused, so the handler would skip them one by one; archiving them is the same
-- outcome without 46 rounds of read-and-skip. pgmq archives rather than deletes,
-- so the record of what was queued survives (red line #9's retention applies).
DO $$
DECLARE
  v_msg record;
BEGIN
  FOR v_msg IN SELECT msg_id FROM pgmq.read('crawl', 1, 1000) LOOP
    PERFORM pgmq.archive('crawl', v_msg.msg_id);
  END LOOP;
END
$$;
