-- A client's profile, and the classifier's view of who an instrument binds.
--
-- Until now a firm could say two things about a client - entrepreneur or
-- investor, and which topics - and the classifier two things about a document.
-- Neither could say who a rule binds. A payment services regulation reached
-- every founder a firm advises, the construction company included, and the one
-- client it actually concerned, the licensed payment institution, looked like
-- the rest. A law firm answers "does this concern Client X" by sector and
-- licence; now so do we.
--
-- Decided 2026-09-13 (CLAUDE.md red line #6 updated with it): a profile is made
-- of CLOSED LISTS - sectors, regulated statuses, a language - checked here as
-- well as in the application. Closed lists describe a company's regulatory
-- position and cannot hold a name, a note or anything else personal; a free-text
-- field would. Adding a value is a migration, so the classifier prompt, the
-- database and the panel learn it together (packages/core/src/domain/profile.ts
-- and a test that compares this file with it).
--
-- Also here, because the same day's work needs it:
--   * nine new topics for the lawyer's own reading (procedure, rent, consumer,
--     criminal, family...), and `document_tags.practice_relevant`, so a document
--     that concerns no business client but matters to legal practice is kept -
--     it came back `none` and was dropped before;
--   * `practice` as a summary lens: such a document is written up once, for the
--     lawyer. `practice` is not a segment; it reaches no client.

--------------------------------------------------------------------------------
-- 1. The client's profile
--------------------------------------------------------------------------------

ALTER TABLE recipients
  ADD COLUMN sectors  text[] NOT NULL DEFAULT '{}',
  ADD COLUMN licenses text[] NOT NULL DEFAULT '{}',
  ADD COLUMN language text   NOT NULL DEFAULT 'tr';

ALTER TABLE recipients
  ADD CONSTRAINT recipients_sectors_valid CHECK (sectors <@ ARRAY[
    'fintech_payments', 'banking_finance', 'capital_markets', 'crypto_assets',
    'insurance', 'energy', 'telecom_it', 'ecommerce_retail', 'manufacturing',
    'construction_real_estate', 'health_pharma', 'food_agriculture',
    'logistics_transport', 'tourism', 'media_advertising', 'education',
    'automotive', 'professional_services'
  ]::text[]),
  ADD CONSTRAINT recipients_licenses_valid CHECK (licenses <@ ARRAY[
    'payment_institution', 'e_money_institution', 'bank', 'financing_company',
    'investment_firm', 'portfolio_manager', 'crypto_asset_provider',
    'listed_company', 'insurer', 'insurance_intermediary', 'energy_licensee',
    'telecom_operator', 'ecommerce_intermediary', 'aml_obliged',
    'data_controller_verbis', 'incentive_holder', 'technopark_rnd', 'exporter',
    'public_contractor', 'free_zone'
  ]::text[]),
  ADD CONSTRAINT recipients_language_valid CHECK (language IN ('tr', 'en')),
  -- Topic interests were free text at the API until today. Closed like the rest.
  ADD CONSTRAINT recipients_topic_interests_valid CHECK (topic_interests <@ ARRAY[
    'tax', 'capital_markets', 'banking', 'data_protection', 'competition',
    'labour', 'intellectual_property', 'incentives_and_grants', 'foreign_trade',
    'energy', 'insurance', 'public_procurement', 'aml_and_fx', 'corporate',
    'procedure_and_enforcement', 'real_estate', 'consumer', 'health', 'criminal',
    'family_and_inheritance', 'administrative', 'it_and_telecom', 'environment'
  ]::text[]);

--------------------------------------------------------------------------------
-- 2. The classifier's view of an instrument
--------------------------------------------------------------------------------

ALTER TABLE document_tags
  ADD COLUMN sectors           text[]  NOT NULL DEFAULT '{}',
  ADD COLUMN licenses          text[]  NOT NULL DEFAULT '{}',
  ADD COLUMN practice_relevant boolean NOT NULL DEFAULT false;

ALTER TABLE document_tags
  ADD CONSTRAINT document_tags_sectors_valid CHECK (sectors <@ ARRAY[
    'fintech_payments', 'banking_finance', 'capital_markets', 'crypto_assets',
    'insurance', 'energy', 'telecom_it', 'ecommerce_retail', 'manufacturing',
    'construction_real_estate', 'health_pharma', 'food_agriculture',
    'logistics_transport', 'tourism', 'media_advertising', 'education',
    'automotive', 'professional_services'
  ]::text[]),
  ADD CONSTRAINT document_tags_licenses_valid CHECK (licenses <@ ARRAY[
    'payment_institution', 'e_money_institution', 'bank', 'financing_company',
    'investment_firm', 'portfolio_manager', 'crypto_asset_provider',
    'listed_company', 'insurer', 'insurance_intermediary', 'energy_licensee',
    'telecom_operator', 'ecommerce_intermediary', 'aml_obliged',
    'data_controller_verbis', 'incentive_holder', 'technopark_rnd', 'exporter',
    'public_contractor', 'free_zone'
  ]::text[]),
  ADD CONSTRAINT document_tags_topics_valid CHECK (topics <@ ARRAY[
    'tax', 'capital_markets', 'banking', 'data_protection', 'competition',
    'labour', 'intellectual_property', 'incentives_and_grants', 'foreign_trade',
    'energy', 'insurance', 'public_procurement', 'aml_and_fx', 'corporate',
    'procedure_and_enforcement', 'real_estate', 'consumer', 'health', 'criminal',
    'family_and_inheritance', 'administrative', 'it_and_telecom', 'environment'
  ]::text[]);

--------------------------------------------------------------------------------
-- 3. The practice lens
--------------------------------------------------------------------------------

ALTER TABLE summaries DROP CONSTRAINT summaries_audience_valid;
ALTER TABLE summaries
  ADD CONSTRAINT summaries_audience_valid CHECK (audience IN ('entrepreneur', 'investor', 'practice'));

--------------------------------------------------------------------------------
-- 4. Erasure clears the profile too
--------------------------------------------------------------------------------
-- The narrowing that made a person a target is personal data about them; the
-- profile narrows further than topics did, so it goes the same way. Language is
-- reset as well: "reads English" is a fact about a person.

CREATE OR REPLACE FUNCTION app.erase_recipient(p_recipient_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_token  text;
  v_erased integer;
BEGIN
  v_token := replace(gen_random_uuid()::text, '-', '');

  UPDATE public.recipients
     SET email = 'silindi-' || v_token || '@erased.invalid',
         topic_interests = '{}',
         sectors = '{}',
         licenses = '{}',
         language = 'tr',
         -- Kept: consent_source and consent_at are facts about the consent, not
         -- about the person, and ETK requires the firm to be able to evidence them.
         consent_evidence = NULL,
         unsubscribe_token = 'erased-' || v_token,
         deleted_at = COALESCE(deleted_at, now()),
         updated_at = now()
   WHERE id = p_recipient_id
     AND email NOT LIKE 'silindi-%@erased.invalid';

  GET DIAGNOSTICS v_erased = ROW_COUNT;
  RETURN v_erased > 0;
END;
$$;

REVOKE ALL ON FUNCTION app.erase_recipient(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.erase_recipient(uuid) TO mr_app;
