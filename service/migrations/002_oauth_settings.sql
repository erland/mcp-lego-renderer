-- Dedicated auth role must be provisioned by operator, separate from runtime and migration role.
CREATE SCHEMA lego_auth;
REVOKE ALL ON SCHEMA lego_auth FROM PUBLIC;
CREATE TABLE lego_auth.identities (
  owner_id uuid PRIMARY KEY,
  issuer text NOT NULL,
  subject text NOT NULL,
  UNIQUE(issuer,subject)
);
CREATE TABLE lego_auth.clients (
  id text PRIMARY KEY,
  redirect_uris text[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE lego_auth.flows (
  state_hash text PRIMARY KEY,
  browser_hash text NOT NULL,
  nonce text NOT NULL,
  upstream_verifier text NOT NULL,
  request jsonb,
  expires_at timestamptz NOT NULL
);
CREATE TABLE lego_auth.sessions (
  token_hash text PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES lego_auth.identities(owner_id),
  expires_at timestamptz NOT NULL
);
CREATE TABLE lego_auth.consents (
  token_hash text PRIMARY KEY,
  session_hash text NOT NULL REFERENCES lego_auth.sessions(token_hash) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES lego_auth.identities(owner_id),
  request jsonb NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE lego_auth.codes (
  token_hash text PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES lego_auth.identities(owner_id),
  client_id text NOT NULL REFERENCES lego_auth.clients(id),
  redirect_uri text NOT NULL,
  challenge text NOT NULL,
  scope text NOT NULL,
  resource text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE lego_auth.grants (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES lego_auth.identities(owner_id),
  client_id text NOT NULL REFERENCES lego_auth.clients(id),
  scope text NOT NULL,
  resource text NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE TABLE lego_auth.refresh (
  token_hash text PRIMARY KEY,
  grant_id uuid NOT NULL REFERENCES lego_auth.grants(id) ON DELETE CASCADE,
  used_at timestamptz
);
CREATE INDEX auth_flows_expiry ON lego_auth.flows(expires_at);
CREATE INDEX auth_sessions_expiry ON lego_auth.sessions(expires_at);
CREATE INDEX auth_consents_expiry ON lego_auth.consents(expires_at);
CREATE INDEX auth_codes_expiry ON lego_auth.codes(expires_at);
CREATE INDEX auth_grants_expiry ON lego_auth.grants(expires_at);
CREATE TABLE lego.settings (
  owner_id uuid PRIMARY KEY,
  width integer NOT NULL CHECK(width BETWEEN 128 AND 2048),
  height integer NOT NULL CHECK(height BETWEEN 128 AND 2048),
  view text NOT NULL CHECK(view IN ('iso','front','side','top'))
);
ALTER TABLE lego.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE lego.settings FORCE ROW LEVEL SECURITY;
CREATE POLICY settings_owner ON lego.settings USING (owner_id=nullif(current_setting('lego.owner_id',true),'')::uuid) WITH CHECK (owner_id=nullif(current_setting('lego.owner_id',true),'')::uuid);
REVOKE ALL ON lego.settings FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA lego_auth FROM PUBLIC;
GRANT USAGE ON SCHEMA lego_auth TO lego_auth_runtime;
GRANT SELECT, INSERT ON lego_auth.identities,lego_auth.clients TO lego_auth_runtime;
GRANT SELECT, INSERT, DELETE ON lego_auth.flows,lego_auth.sessions,lego_auth.consents,lego_auth.codes TO lego_auth_runtime;
GRANT SELECT, INSERT, DELETE, UPDATE ON lego_auth.grants,lego_auth.refresh TO lego_auth_runtime;
GRANT SELECT,INSERT,UPDATE ON lego.settings TO lego_runtime;
