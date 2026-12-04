-- Row-level security on the spend ledger, which I left off.
--
-- `20260926140000` revoked every privilege on `ai_calls` from PUBLIC and granted
-- none to `mr_app`, which is the access control that matters - the API's role
-- cannot reach the table at all. But `npm run db:audit` asks a different and
-- better question: is RLS *on*. It caught this immediately, which is the reason
-- the audit reads the live database rather than the migration text.
--
-- The right shape here is the one `trial_claims` already uses: enabled, FORCED,
-- and with **no policy at all**. There is no tenant to isolate - what the product
-- spends is not a firm's data - so there is no correct policy to write. Enabled
-- with no policy means every non-owner sees nothing, which is exactly right, and
-- FORCE means that stays true if the table ever changes hands.
--
-- Belt and braces on purpose: the grant is the lock, and this is the deadbolt for
-- the day somebody adds a convenience grant without thinking it through.

ALTER TABLE ai_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_calls FORCE ROW LEVEL SECURITY;

COMMENT ON TABLE ai_calls IS
  'Her model çağrısının ne tuttuğu. Para toplamının tek doğru yeri burasıdır; summaries.input_tokens o satırı üreten çağrının kullanımıdır, satırın kendi payı değildir. Kişisel veri taşımaz. RLS açık ve FORCE, politika yok: kiracı verisi değil, o yüzden yazılacak doğru bir politika da yok — sahibi dışında kimse okuyamaz.';
