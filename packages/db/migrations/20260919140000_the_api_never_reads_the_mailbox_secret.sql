-- The API role cannot read the mailbox secret, because it never needs to.
--
-- `email_accounts.refresh_token_ciphertext` is the firm's Google or Microsoft
-- refresh token, sealed with AES-256-GCM and an AAD of the org id. The key is
-- in the process environment, never in the database, so the ciphertext on its
-- own is not a credential - which is why this is the last of today's findings
-- rather than the first.
--
-- It is still a column mr_app had no reason to see. Traced 2026-09-19: exactly
-- one query reads it, `loadSendableDelivery`, and its only caller is the
-- worker's deliver handler on the owner connection. The API writes the column
-- when a mailbox is connected and never reads it back; `delivery.ts` elsewhere
-- selects `id` alone, and the retention sweep runs as the owner.
--
-- So the grant goes rather than a role check. A trigger can be reasoned around;
-- a column the role cannot select is not a question anyone has to answer
-- correctly. 20260919130000 already stops a non-owner from *replacing* the
-- mailbox, which is the attack that matters - a sealed token is protected
-- against being read, not against being swapped for someone else's.
--
-- Postgres cannot subtract one column from a table-level SELECT, so the grant
-- is rebuilt column by column. The list is generated from the catalogue, not
-- typed. One consequence worth knowing before it surprises somebody: a future
-- column on this table is not readable by mr_app until it is granted here. That
-- fails in the direction we want and it fails loudly, in the test suite.

REVOKE SELECT ON email_accounts FROM mr_app;

GRANT SELECT (
  id,
  org_id,
  provider,
  email_address,
  token_key_version,
  scopes_granted,
  daily_send_limit,
  connected_by_user_id,
  connected_at,
  revoked_at,
  last_error_at,
  last_error,
  created_at,
  updated_at
) ON email_accounts TO mr_app;
