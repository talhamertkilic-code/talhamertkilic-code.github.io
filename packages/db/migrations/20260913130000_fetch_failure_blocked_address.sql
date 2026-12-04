-- Two new ways a request can end, from the 2026-09-13 security audit.
--
-- blocked_address - the URL, or a redirect it led to, resolves to a private,
--   loopback or link-local address: the cloud metadata service, the local
--   machine, the office network. Refused before any request is made
--   (packages/fetcher/src/address-guard.ts). Until now nothing checked where a
--   link on an institution's page pointed, and a defaced page or a hijacked DNS
--   record could have pointed the worker at the metadata service - whose answer
--   is the machine's cloud credentials - and had the answer stored and
--   summarised like a regulation.
--
-- too_large - the answer exceeded the size we hold in memory (50 MB). Without a
--   ceiling, one enormous or endless response could exhaust the worker and stop
--   every source.
--
-- Both are recorded in fetch_attempts like any other outcome, because the
-- answer to "what did you do on our site" includes what we refused to do.
-- Their own migration: a value added to an enum cannot be used in the
-- transaction that adds it.

ALTER TYPE fetch_failure_kind ADD VALUE IF NOT EXISTS 'blocked_address';
ALTER TYPE fetch_failure_kind ADD VALUE IF NOT EXISTS 'too_large';
