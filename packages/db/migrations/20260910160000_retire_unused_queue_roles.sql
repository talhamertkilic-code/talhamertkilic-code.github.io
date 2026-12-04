-- Three worker roles that reported themselves healthy while doing nothing.
--
-- pgmq holds queues named extract, classify and summarise, created for a
-- pipeline split across queues. The pipeline runs inline inside one crawl pass
-- instead, and nothing has ever written to those three. The worker consumed them
-- anyway, and every consumer writes a heartbeat.
--
-- That is the part that mattered. `worker_heartbeats` is not bookkeeping: an
-- alerting system inside the thing it monitors cannot report its own death, so
-- this table is what an external monitor reads to notice we stopped. It listed
-- eight healthy roles where five existed - three of them permanently fresh,
-- reporting successful idleness at work that was never assigned.
--
-- The consumers are gone as of this migration's commit. Their rows have to go
-- with them: left behind, they would sit at a fixed timestamp forever and turn
-- the removal into a permanent stale-heartbeat alarm, which is the same lie
-- pointing the other way.
--
-- The queues themselves stay. They are empty, they cost nothing, and dropping a
-- queue is the kind of destructive tidying that is regretted the day someone
-- does split the pipeline.

DELETE FROM worker_heartbeats
 WHERE role IN ('extract', 'classify', 'summarise');
