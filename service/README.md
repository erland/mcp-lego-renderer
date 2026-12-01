# LEGO MCP service (DEV-005–006)

Development/test foundation and verified OAuth candidate. Do not deploy publicly before production hardening and live acceptance. No upload, download, queue tool, dispatcher or Modal.

Node 22.16.0, PostgreSQL 16 test database. Provision a separate database and a restricted LOGIN role named lego_runtime (no superuser, no BYPASSRLS, no CREATEROLE or CREATEDB, no membership of the migration role). Do not use shared Blender Workspace database. Set MIGRATION_DATABASE_URL to migration owner; DATABASE_URL and TEST_DATABASE_URL to runtime user; TEST_MIGRATION_DATABASE_URL to migration user in an isolated disposable test database. See CI workflow for disposable fixture provisioning. Never use live database for tests.

```sh
npm ci --ignore-scripts
npm run build
npm run db:migrate
npm test
```

The CI-generated package-lock.json is committed. CI requires npm ci with this lock; never regenerate it implicitly. For explicit loopback development only, set LEGO_ENABLE_INTERNAL_TEST_AUTH=1, NODE_ENV=test and LEGO_TEST_CREDENTIALS to a JSON array of records with ownerId (UUID) and token (43+ random base64url characters). Then npm run dev:test-server. This test-only entrypoint binds fixed 127.0.0.1; never expose it publicly. Use bearer auth on /mcp. Tokens must be generated locally and never checked in. Read-only metadata tools; artifact bytes are not available. See docs/dev-005-verification.md.

Verified: DEV-005 CI #6 (46697015052), real PostgreSQL 16.16 and HTTP MCP, 7/7 test entries, committed-lock npm ci and TypeScript build PASS. This is not a public production authentication endpoint. See final verification evidence.


## DEV-006 OAuth (verified integration candidate)

Do not publish testauth. The new `npm start` entrypoint is Google OIDC + local OAuth only. Configure a separate dedicated PostgreSQL database with both `lego_runtime` and `lego_auth_runtime` LOGIN roles, each NOSUPERUSER NOCREATEROLE NOCREATEDB NOINHERIT NOBYPASSRLS, no membership of each other or the migration owner. Migration role owns schemas and applies both migrations. Grant CONNECT to the two runtime roles; schema/table grants are assigned by migrations. Use TEST_AUTH_DATABASE_URL for the new integration tests against disposable PostgreSQL. Use `npm ci` with the committed updated lock. Strict npm ci verification has passed.

Required settings (secrets in environment, not source):
- DATABASE_URL: restricted metadata role; AUTH_DATABASE_URL: restricted auth role; MIGRATION_DATABASE_URL: separate migration process only.
- PUBLIC_ORIGIN: canonical HTTPS origin without path or trailing slash.
- GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET: dedicated Google web OAuth client; exact registered callback PUBLIC_ORIGIN/auth/google/callback.
- GOOGLE_ALLOWED_EMAILS: mandatory explicit comma-separated pilot allowlist of verified email addresses.
- OAUTH_ALLOWED_REDIRECT_URIS: comma-separated **exact** HTTPS callback URIs actually provided by trusted MCP clients; not wildcards or guessed OpenAI URLs.
- OAUTH_SIGNING_KEY: base64 PKCS8 DER Ed25519 key (generate `openssl genpkey -algorithm ED25519 -outform DER | openssl base64 -A`).
- HOST defaults to 127.0.0.1; binding 0.0.0.0 requires LEGO_TLS_PROXY_READY=1 and actual private HTTPS reverse proxy forwarding canonical Host. PORT defaults to 3000. No production proxy for internal mode. Disable callback query logging at proxy. No cookie secret reuse, no production secrets in CI.

Browser settings at /settings. Discovery at /.well-known/oauth-authorization-server and /.well-known/oauth-protected-resource/mcp; registration is restricted DCR only, no client metadata URL fetch. OAuth login includes explicit consent. Access JWT 15 minutes max, refresh families 30 days absolute; replay revokes the family. Session cookie 8 hours, browser logout only invalidates session, refresh revocation endpoint separate. Google credentials never exposed as MCP tokens. Local tests use fixture issuer signing keys/JWKS and real HTTP code exchange, never Google production account. Actual ChatGPT registration, browser consent/redirect, TLS and Google live are acceptance gates DEV-012. Production security review, distributed abuse protection, expired-record cleanup operations and signing-key rotation before public access; do not treat a green fixture test as live readiness.

Verified: DEV-006 CI #12 (46700582753), real PostgreSQL 16.16 and OAuth/MCP HTTP integration with a simulated Google OIDC provider, 14/14 test entries, no skipped tests, committed-lock npm ci and TypeScript build PASS; all renderer regressions PASS. Live Google/ChatGPT and pre-publication hardening remain outstanding. See docs/dev-006-verification.md.
