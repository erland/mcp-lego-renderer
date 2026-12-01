# LEGO MCP service (DEV-005)

Development/test foundation only. Do not deploy behind Coolify or any public proxy. No OAuth, upload, download, queue tool, dispatcher or Modal.

Node 22.16.0, PostgreSQL 16 test database. Provision a separate database and a restricted LOGIN role named lego_runtime (no superuser, no BYPASSRLS, no CREATEROLE or CREATEDB, no membership of the migration role). Do not use shared Blender Workspace database. Set MIGRATION_DATABASE_URL to migration owner; DATABASE_URL and TEST_DATABASE_URL to runtime user; TEST_MIGRATION_DATABASE_URL to migration user in an isolated disposable test database. See CI workflow for disposable fixture provisioning. Never use live database for tests.

```sh
npm ci --ignore-scripts
npm run build
npm run db:migrate
npm test
```

The CI-generated package-lock.json is committed. CI requires npm ci with this lock; never regenerate it implicitly. For explicit loopback development only, set LEGO_ENABLE_INTERNAL_TEST_AUTH=1, NODE_ENV=test and LEGO_TEST_CREDENTIALS to a JSON array of records with ownerId (UUID) and token (43+ random base64url characters). Then npm run dev:test-server. Bind is fixed 127.0.0.1; no production start script. Use bearer auth on /mcp. Tokens must be generated locally and never checked in. Read-only metadata tools; artifact bytes are not available. See docs/dev-005-verification.md.

Verified: DEV-005 CI #6 (46697015052), real PostgreSQL 16.16 and HTTP MCP, 7/7 test entries, committed-lock npm ci and TypeScript build PASS. This is not a public production authentication endpoint. See final verification evidence.
