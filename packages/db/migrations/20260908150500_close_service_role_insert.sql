-- The last thing service_role could still do to the delivery evidence.
--
-- The previous migration took away UPDATE, DELETE and TRUNCATE and stopped
-- there, which left the more interesting verb: INSERT. Editing a delivery record
-- is tampering, but *fabricating* one is worse - `deliveries` is what a firm
-- shows to prove a commercial electronic message was sent and consented to, and
-- a row that can be conjured by anyone holding a service key is not proof of
-- anything.
--
-- Nothing in this product uses service_role: the API connects as mr_app, the
-- worker as the owner, and the data layer is plain Postgres and Drizzle rather
-- than supabase-js (CLAUDE.md, portability). The grant is Supabase's default,
-- not a decision anyone here made.
--
-- Found by `npm run db:audit`, which is now the thing that asks.

REVOKE INSERT ON deliveries FROM service_role;
