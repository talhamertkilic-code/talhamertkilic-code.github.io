-- Nothing a public role can reach makes requests for us.
--
-- Installing pg_net for the watchman (20260918130000) left `net.http_post`
-- executable by `anon` and `authenticated`, and both hold USAGE on that
-- schema. Those two roles are what a Supabase anon key becomes, and the anon
-- key is public by design.
--
-- The exposure today is narrow: this project deliberately does not use
-- PostgREST (CLAUDE.md, portability), `net` is not an exposed schema, and no
-- function in `public` runs dynamic SQL, so there is no route anyone can take
-- right now. But the shape is wrong in the way that gets worse quietly -
-- "requests made from our database, by whoever holds the public key, the day
-- somebody exposes a schema" - and it buys nothing. pg_net's own guidance is to
-- revoke it. The URL matters here beyond that: the watchman's request carries
-- the Telegram bot token in its path, so replaying those calls would be the
-- alert channel.
--
-- The same pass closes `app`. Every function written with a REVOKE beside it
-- was closed; the twenty-five written without one - trigger functions mostly,
-- including app.assert_approver_may_sign from an hour ago - were reachable
-- through PUBLIC. Neither anon nor authenticated has USAGE on `app` today, so
-- none of them could be called, and that is exactly the protection that
-- vanishes the day somebody grants USAGE for an unrelated reason.
--
-- mr_app keeps precisely what it can execute today, listed function by
-- function. Generated from the live catalogue rather than typed, because the
-- first attempt at this was typed and named a signature that does not exist -
-- and a grant list with a typo in it is a migration that fails at 3am.
-- app.current_org_id is in it for a reason worth knowing: every RLS policy
-- calls it, so closing it to PUBLIC without this line would refuse every
-- tenant-scoped query in the product.

REVOKE ALL ON SCHEMA net FROM anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA net FROM anon, authenticated, PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA net FROM anon, authenticated, PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA net REVOKE ALL ON FUNCTIONS FROM PUBLIC;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION app.accept_dpa(p_org_id uuid, p_user_id uuid) TO mr_app;
GRANT EXECUTE ON FUNCTION app.accept_invitation(p_token_hash text, p_auth_subject text, p_email text) TO mr_app;
GRANT EXECUTE ON FUNCTION app.acquire_domain_lease(p_domain text, p_worker text, p_min_delay interval, p_budget integer, p_lease_ttl interval) TO mr_app;
GRANT EXECUTE ON FUNCTION app.assert_approver_may_sign() TO mr_app;
GRANT EXECUTE ON FUNCTION app.assert_delivery_is_permitted() TO mr_app;
GRANT EXECUTE ON FUNCTION app.assert_delivery_row_is_permitted() TO mr_app;
GRANT EXECUTE ON FUNCTION app.assert_delivery_send_is_permitted() TO mr_app;
GRANT EXECUTE ON FUNCTION app.assert_dpa_signed() TO mr_app;
GRANT EXECUTE ON FUNCTION app.assert_no_personal_data(p_payload jsonb) TO mr_app;
GRANT EXECUTE ON FUNCTION app.attempt_is_failure(p_url text, p_http_status integer, p_failure_kind text) TO mr_app;
GRANT EXECUTE ON FUNCTION app.begin_oauth_flow(p_state_hash text, p_org_id uuid, p_user_id uuid, p_provider email_provider, p_pkce_verifier text) TO mr_app;
GRANT EXECUTE ON FUNCTION app.calendar_feed_items(p_token_hash text, p_from date, p_to date) TO mr_app;
GRANT EXECUTE ON FUNCTION app.calendar_feed_known(p_token_hash text) TO mr_app;
GRANT EXECUTE ON FUNCTION app.charge_domain_requests(p_domain text, p_extra integer, p_now timestamp with time zone) TO mr_app;
GRANT EXECUTE ON FUNCTION app.choose_trial_plan(p_user_id uuid, p_plan_key text) TO mr_app;
GRANT EXECUTE ON FUNCTION app.claim_delivery_for_sending(p_delivery_id uuid, p_stale_after interval) TO mr_app;
GRANT EXECUTE ON FUNCTION app.claim_trial(p_mailbox_key text, p_org_id uuid) TO mr_app;
GRANT EXECUTE ON FUNCTION app.close_account(p_user_id uuid) TO mr_app;
GRANT EXECUTE ON FUNCTION app.consume_oauth_state(p_state_hash text) TO mr_app;
GRANT EXECUTE ON FUNCTION app.count_queue_archives(p_days integer) TO mr_app;
GRANT EXECUTE ON FUNCTION app.current_context(p_auth_subject text) TO mr_app;
GRANT EXECUTE ON FUNCTION app.current_org_id() TO mr_app;
GRANT EXECUTE ON FUNCTION app.default_notification_preference() TO mr_app;
GRANT EXECUTE ON FUNCTION app.demoting_rule(p_org uuid, p_document uuid) TO mr_app;
GRANT EXECUTE ON FUNCTION app.document_is_current(p_document_id uuid, p_days integer) TO mr_app;
GRANT EXECUTE ON FUNCTION app.domain_daily_budget(p_domain text) TO mr_app;
GRANT EXECUTE ON FUNCTION app.draft_priority_on_insert() TO mr_app;
GRANT EXECUTE ON FUNCTION app.due_notifications(p_now timestamp with time zone) TO mr_app;
GRANT EXECUTE ON FUNCTION app.due_sources(p_now timestamp with time zone) TO mr_app;
GRANT EXECUTE ON FUNCTION app.enforce_recipient_limit() TO mr_app;
GRANT EXECUTE ON FUNCTION app.enforce_seat_limit() TO mr_app;
GRANT EXECUTE ON FUNCTION app.enqueue_from_app(p_queue text, p_payload jsonb) TO mr_app;
GRANT EXECUTE ON FUNCTION app.erase_recipient(p_recipient_id uuid) TO mr_app;
GRANT EXECUTE ON FUNCTION app.forget_revoked_mailbox_key() TO mr_app;
GRANT EXECUTE ON FUNCTION app.freeze_approved_draft_text() TO mr_app;
GRANT EXECUTE ON FUNCTION app.is_within_window(p_windows jsonb, p_at timestamp with time zone) TO mr_app;
GRANT EXECUTE ON FUNCTION app.mark_source_polled(p_source_id uuid, p_tier crawl_tier) TO mr_app;
GRANT EXECUTE ON FUNCTION app.org_entitlement_limit(p_org_id uuid, p_key text) TO mr_app;
GRANT EXECUTE ON FUNCTION app.org_has_entitlement(p_org_id uuid, p_key text) TO mr_app;
GRANT EXECUTE ON FUNCTION app.protect_last_owner() TO mr_app;
GRANT EXECUTE ON FUNCTION app.protect_last_owner_on_update() TO mr_app;
GRANT EXECUTE ON FUNCTION app.publication_observations(p_source_id uuid, p_days integer) TO mr_app;
GRANT EXECUTE ON FUNCTION app.purge_queue_archives(p_days integer, p_cap integer) TO mr_app;
GRANT EXECUTE ON FUNCTION app.raise_alert(p_dedupe_key text, p_severity alert_severity, p_message_tr text, p_source_id uuid, p_runway_minutes integer) TO mr_app;
GRANT EXECUTE ON FUNCTION app.raise_partner_inquiry(p_org_id uuid, p_user_id uuid, p_message_tr text, p_expected_seats integer) TO mr_app;
GRANT EXECUTE ON FUNCTION app.recipients_in_use(p_org_id uuid) TO mr_app;
GRANT EXECUTE ON FUNCTION app.record_index_check(p_source_id uuid, p_url text, p_outcome text, p_etag text, p_last_modified text, p_content_hash text, p_now timestamp with time zone) TO mr_app;
GRANT EXECUTE ON FUNCTION app.release_domain_lease(p_domain text, p_succeeded boolean, p_retry_after interval, p_failure_limit integer, p_circuit_pause interval, p_rate_limited boolean) TO mr_app;
GRANT EXECUTE ON FUNCTION app.reprioritise_open_drafts(p_org uuid) TO mr_app;
GRANT EXECUTE ON FUNCTION app.resolve_membership(p_auth_subject text) TO mr_app;
GRANT EXECUTE ON FUNCTION app.seat_limit(p_org_id uuid) TO mr_app;
GRANT EXECUTE ON FUNCTION app.seats_in_use(p_org_id uuid) TO mr_app;
GRANT EXECUTE ON FUNCTION app.sign_up(p_auth_subject text, p_email text, p_mailbox_key text, p_plan_key text) TO mr_app;
GRANT EXECUTE ON FUNCTION app.silent_sources(p_now timestamp with time zone) TO mr_app;
GRANT EXECUTE ON FUNCTION app.stalled_indexes(p_now timestamp with time zone) TO mr_app;
GRANT EXECUTE ON FUNCTION app.subscription_is_live(p_org_id uuid) TO mr_app;
GRANT EXECUTE ON FUNCTION app.sync_client_delivery_freeze() TO mr_app;
GRANT EXECUTE ON FUNCTION app.touch_updated_at() TO mr_app;
GRANT EXECUTE ON FUNCTION app.unsubscribe_base(p_org_id uuid, p_default text) TO mr_app;
