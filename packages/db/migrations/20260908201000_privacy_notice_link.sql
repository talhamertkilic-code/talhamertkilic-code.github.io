-- Where the firm's privacy notice lives, so every client email can point at it.
--
-- The duty to inform under KVKK m.10 belongs to the controller, which is the law
-- firm and not us - the notice is theirs, given when they take the client on.
-- But our email is the vehicle that reaches the data subject, and a commercial
-- electronic message that identifies its sender and then offers no route to
-- "what do you hold about me and why" is a message that generates the complaint
-- rather than the trust.
--
-- Optional rather than mandatory, and deliberately so: a firm may discharge the
-- duty another way, and refusing to send without a URL would substitute our
-- judgement for the controller's on a question that is legally theirs. It is
-- surfaced instead - the go-live checklist asks for it, and its absence is
-- visible rather than silent.

ALTER TABLE org_delivery_settings
  ADD COLUMN privacy_notice_url text,
  -- http(s) only. A javascript: or data: URL in a link we render into somebody's
  -- mail client is the same problem as unescaped markup, arriving by a different
  -- door - and this value is typed by a customer.
  ADD CONSTRAINT org_delivery_settings_privacy_url_is_http
    CHECK (privacy_notice_url IS NULL OR privacy_notice_url ~* '^https?://[^\s]+$');

COMMENT ON COLUMN org_delivery_settings.privacy_notice_url IS
  'The firm''s own KVKK aydınlatma metni. The firm is the controller and the notice is theirs; this is the slot that puts it in front of the client.';
