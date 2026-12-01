CREATE SCHEMA lego_modal;
REVOKE ALL ON SCHEMA lego_modal FROM PUBLIC;
CREATE TABLE lego_modal.accounts (
  owner_id uuid PRIMARY KEY,
  revision uuid NOT NULL,
  status text NOT NULL CHECK(status IN ('verified','verification_failed','disconnected')),
  key_version integer,
  iv bytea,
  ciphertext bytea,
  auth_tag bytea,
  token_fingerprint bytea UNIQUE,
  verified_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (status='disconnected' AND key_version IS NULL AND iv IS NULL AND ciphertext IS NULL AND auth_tag IS NULL AND token_fingerprint IS NULL AND verified_at IS NULL)
    OR
    (status IN ('verified','verification_failed') AND key_version IS NOT NULL AND key_version=1 AND iv IS NOT NULL AND octet_length(iv)=12 AND ciphertext IS NOT NULL AND octet_length(ciphertext) BETWEEN 1 AND 2048 AND auth_tag IS NOT NULL AND octet_length(auth_tag)=16 AND token_fingerprint IS NOT NULL AND octet_length(token_fingerprint)=32 AND verified_at IS NOT NULL)
  )
);
ALTER TABLE lego_modal.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE lego_modal.accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY modal_owner ON lego_modal.accounts USING(owner_id=nullif(current_setting('lego.owner_id',true),'')::uuid) WITH CHECK(owner_id=nullif(current_setting('lego.owner_id',true),'')::uuid);
REVOKE ALL ON lego_modal.accounts FROM PUBLIC;
GRANT USAGE ON SCHEMA lego_modal TO lego_modal_runtime;
GRANT SELECT, INSERT, UPDATE ON lego_modal.accounts TO lego_modal_runtime;
