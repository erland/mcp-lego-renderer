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


## DEV-007 file transfer (verified integration candidate)

Production OAuth entrypoint now requires LEGO_PRIVATE_STORAGE (absolute canonical private directory owned by service UID, permissions 0700; parent must exist), LEGO_INSPECT_SCRIPT (absolute trusted renderer/inspect_upload.py), LEGO_LDRAW_DIR (absolute pinned official LDraw library, provisioned and hash-checked at deployment) and optionally LEGO_PYTHON (absolute trusted interpreter, defaults /usr/bin/python3). Install Python and the renderer core alongside service, no Docker socket or renderer invocation from MCP. The bounded preflight reads original bytes on stdin and returns only summary/hash; never starts Modal or renders. Deployment image and volume quotas/backup/reconciliation remain DEV-011. Native file host allowlist LEGO_NATIVE_ALLOWED_HOSTS is comma-separated exact DNS hostnames; unset disables native fetch while text and base64 remain usable. Set only hosts observed and approved for native transfer in pilot; every redirect is checked and pinned. Do not copy signed URLs to logs. HTTPS only; egress policy should independently deny internal networks. No proxy credentials passed.
- lego_upload_model: requires read+write under current MCP gate; name and exactly one of text (200000 UTF-8 bytes), base64 (180000 decoded bytes, canonical padded encoding), file (file_id,download_url, optional file_name/mime_type; max 8 MiB). Outer JSON limit 256 KiB. File metadata untrusted, not used as filesystem path or type proof.
- lego_get_render_image: read scope, actual PNG image block <=1024x1024 and <=4 MiB; no resize, no partial output. Larger PNGs via private download. /download/model/:id and /download/artifact/:id require authenticated browser session for same owner (not bearer URL, no public signed link).
- Model source and artifact bytes stored by owner UUID and SHA-256, atomic no-overwrite publication, mode 0400. Integrity checked again on bytes read. Metadata-only DEV-005 fixtures cannot download. Trusted controller calls Transfers.publishWorkerResult with worker manifest and verified output bytes; no public artifact write API. DEV-009 must validate sandbox identity/manifest options/expected provenance and manage job state; this step does not dispatch. Byte publication precedes transactional DB visibility; orphan/staging reconciliation and lifecycle deletion remain DEV-010/011.
- Preliminary caps: 4 concurrent uploads and 4 concurrent verified reads per process, 100 stored models/128 MiB source metadata sum per owner, 256 MiB artifact metadata sum per owner, 64 MiB job result, 32 MiB individual artifact. These are admission limits, not comprehensive storage quota under abnormal failures. Existing renderer limits apply. No public deployment before live/security acceptance.
- CI: service workflow includes actual TLS with local certificate and simulated DNS; worker workflow exercises actual generated worker output and pinned preflight through real PostgreSQL, OAuth bearer MCP and session downloads. Fixture dial maps vetted public address to loopback only in tests; no production bypass. Live native host/ChatGPT/browser verified in DEV-012.

Verified: DEV-007 service CI #16 (46708038324) and worker CI #20 (46708038186), 15/15 service test entries and 4/4 transfer test entries, actual local TLS with simulated DNS, three matching MPD input hashes, real worker PNG/PDF/CSV/JSON byte-identical across authenticated transfer; both archives independently hash checked. All prior regressions PASS. Live native host/egress and storage lifecycle remain future acceptance work. See docs/dev-007-verification.md.
