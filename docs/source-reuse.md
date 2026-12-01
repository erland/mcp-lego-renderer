# Källanalys: Blender Workspace

Underlag: bifogad `blender-workspace-main.zip`, SHA-256 `ce395d6fe22ff1fb32692aa55a862e0a1dfcc71a7e7d7f7926fbcf4837e3f9a1`, 350 ZIP-poster. `service/package.json` anger 0.8.0. Läsning av källkod och dokumentation, inte körning. Källprojektet är referens, inte nytt projekts startkod. Bevara original-ZIP separat.

| Område | Faktiskt källstöd (relativt blender-workspace-main/) | Åtgärd |
|---|---|---|
| MCP/HTTP | service/src/app.ts; service/src/mcp/project-tools.ts; service/package.json | återanvänd transportmönster och testprinciper, nya lego-verktyg |
| OAuth | service/src/auth/oauth.ts; google-server.ts; google-store.ts; service/docs/dev-008-google.md; service/docs/dev-008-oauth.md | adaptera scopes, resource, isolerad issuer/DB och nya secrets |
| Modal accounts | service/src/modal/modal-accounts.ts; modal-token-verifier.ts; service/docs/dev-009-modal-accounts.md | återanvänd krypterad per-owner konto- och verifieringslogik, UI för credentials |
| Jobs | service/src/jobs/dispatcher.ts; job-repository.ts; modal-executor.ts; job-cancellation.ts; job-diagnostics.ts; service/docs/dev-010-dispatcher.md | förenkla till modell + jobb; granska senare cancellation/heartbeat-kod |
| Modal | modal_provider/render_runner.py; runner.py; resource_transfer.py; artifact_validation.py; service/src/jobs/modal-render.ts; job-worker/Dockerfile | fast kommando, block_network, kopiera filer, cleanup; byt BLEND till MPD/PDF/PNG |
| Native fil | service/src/mcp/texture-file-transfer.ts; service/docs/dev-054-native-mcp-texture-transfer.md; service/__tests__/mcp-native-texture-file.test.mjs | generalisera för MPD/LDR; förstärk DNS-rebinding, IPv6 och timeout |
| PNG till MCP | docs/dev-047-mcp-render-image.md; service/src/mcp/project-tools.ts; service/__tests__/mcp-render-image.test.mjs | returnera faktiska PNG bytes, scope, owner, hash; test i verklig ChatGPT |
| Artefakter | service/src/storage/artifact-store.ts; render-artifacts.ts; service/docs/artifact-storage.md | immutable modell/resultat, staging, hash; anpassa PDF/CSV; förenkla bort revisioner |
| Coolify | deploy/coolify.compose.yaml; .github/workflows/release.yml; service/Dockerfile; job-worker/Dockerfile | migrate + API + worker; versionspinnade images och isolerad DB/volym |
| Test | service/__tests__/oauth.test.mjs; google-login.test.mjs; modal-accounts.test.mjs; dispatcher.test.mjs; mcp-render-image.test.mjs; mcp-native-texture-file.test.mjs | återanvänd regressionsfall selektivt |
| Blender workspace | blender_workspace_poc/; service/src/scene/; viewer/; model revisions | inte med i MVP; ingen fri Python eller GLB-editor |

Källans compose använder Google-auth, extern PostgreSQL, separat dispatcher och gemensam persistent artefaktvolym. Dokumentationen beskriver intern OAuth-server med Google som upstream, PKCE och egna Ed25519 JWT. Per-owner Modal-token krypteras med AES-GCM enligt källdokumentationen. Bildverktyget är begränsat till 1024×1024 och 4 MiB för direkt MCP-bild; större bilder levereras separat. Källans statusfil redovisar flera uppskjutna liveacceptanser; detta är inte bevis för att ny tjänst eller ens alla gamla flöden är liveverifierade.

Ingen LICENSE-fil identifierades i ZIP. Källan är tillhandahållen av användaren; klarlägg återanvändnings- och publiceringsrätt innan faktisk kod kopieras. Ingen källkod eller hemlighet kopierad i checkpointen. Vid DEV-005–008 dokumenteras filvis proveniens och hash, licens och anpassningar; referens-ZIP bifogas då. Återanvänd inte livekonfiguration, OAuth-klient, signeringsnycklar eller Modal-tokens.

## Externa referenser (teknikval, inte verifierad exekvering)
- https://www.ldraw.org/docs-main.html — LDraw/MPD-specifikationer
- https://www.ldraw.org/docs-main/licenses/legal-info.html — licensvillkor
- https://tcobbs.github.io/ldview/Downloads.html — LDView
- https://trevorsandy.github.io/lpub3d/ — LPub3D
- https://trevorsandy.github.io/lpub3d/assets/docs/lpub3d/metacommands.html — layoutmetakommandon
- https://github.com/musharna/ldraw-mcp — alternativ att utvärdera om nödvändigt; ej beroende i beslutad MVP

## DEV-005 – rättighetskontroll och avgränsad mönsteråteranvändning

Referens-ZIP återöppnad; SHA-256 oförändrad ce395d6fe22ff1fb32692aa55a862e0a1dfcc71a7e7d7f7926fbcf4837e3f9a1. Granskade service/package.json, service/tsconfig.json, service/src/app.ts, service/src/config.ts, service/src/db/migrations.ts, service/migrations/001_projects.sql och 002_jobs.sql, service/src/jobs/job-repository.ts, service/src/mcp/project-tools.ts, service/__tests__/mcp-projects.test.mjs och .github/workflows/service.yml. Ingen LICENSE-fil i arkivet. Ingen bekräftad publiceringsrätt för faktisk kodöverföring; därför ingen kopiering av källkod, migrationer, tester eller konfiguration. Ny implementation använder observerade mönster: Fastify stateless MCP transport, separat migration, transaktion och ägarkontroll, idempotency samt verklig PG/HTTP-testning. Ny LEGO-specifik datamodell, forced RLS och composite FK; testauth endast loopback/read-only. Valda versionsnummer från referensens package.json är inte kopierad implementation. Tredjepartsberoendens faktiska licenser och transitive lock kontrolleras när npm-lösning är tillgänglig. Inga referenscredentials eller data.


## DEV-006 – OAuth-referens och rättigheter

Samma original-ZIP återöppnad och hash kontrollerad: ce395d6fe22ff1fb32692aa55a862e0a1dfcc71a7e7d7f7926fbcf4837e3f9a1. Granskade service/src/auth/google-server.ts, google-store.ts, oauth.ts, service/docs/dev-008-google.md, service/docs/dev-008-oauth.md och service/package.json. Ingen LICENSE-fil, ingen rättighetsbekräftelse för kopiering; ingen källkod, migration, konfiguration eller credentials överförd. Egen LEGO-implementation använder etablerat mönster Google OIDC upstream, lokal OAuth-AS med Ed25519 JWT och hashade token. Avvikelser/förbättringar: separata DB-roller/schema, exakt redirect-URI-allowlist (inte endast ursprung), serverlagrad engångsstate bunden till Secure-cookie, Google PKCE, explicit samtycke, owner-UUID från issuer/sub, revokering av hel refresh-familj vid replay, aktiv grant-kontroll vid varje MCP-anrop, sessionsbaserade settings med forced RLS. JOSE 6.2.17 väljs från referensens dependency-version, separat npm-registrylås. Ingen delning av signeringsnyckel, DB, owner-ID, sessionscookie eller Google OAuth-client.


## DEV-007 – filöverföringsreferens och rättigheter
Original-ZIP öppnad på nytt: SHA-256 ce395d6fe22ff1fb32692aa55a862e0a1dfcc71a7e7d7f7926fbcf4837e3f9a1. Ingen LICENSE-fil. Granskade service/src/mcp/texture-file-transfer.ts, service/src/storage/artifact-store.ts, service/src/storage/render-artifacts.ts, service/docs/dev-054-native-mcp-texture-transfer.md och service/__tests__/mcp-render-image.test.mjs. Ingen kod, testfil, config eller credential kopierad. Mönster: native descriptor, bounded download, atomic immutable publish, hash före leverans, actual image block. Ny implementation använder direkt IP-anslutning efter full DNS-bedömning, SNI/Host/certifikat mot ursprungligt namn, manuella redirects med ny DNS-kontroll, total timeout inklusive DNS, konservativa specialadressblock för IPv4/IPv6 och exakt konfigurerad host-allowlist. Referensens DNS-check följd av separat fetch kunde innebära ny DNS-resolution. Ny owner+digest-lagring och Python-parser, inga Blender-projektrevisioner. Inga nya npm-beroenden.


## DEV-008 – Modal-kontoreferens och rättigheter

Original-ZIP öppnad på nytt: SHA-256 ce395d6fe22ff1fb32692aa55a862e0a1dfcc71a7e7d7f7926fbcf4837e3f9a1. Ingen LICENSE-fil. Granskade service/src/modal/modal-accounts.ts, modal-token-verifier.ts, service/docs/dev-009-modal-accounts.md och service/package.json. Referensens mönster: en token per ägare, AES-256-GCM med owner-AAD, verifiera före save/replace, endast autentiserad settings, separat owner token till worker. Egen LEGO-implementation, ingen kopierad källkod eller credentials. Förbättringar: forced RLS och separat DB-role/schema, domänseparerad krypteringsnyckel/HMAC, unikt token-ID fingerprint, revisions-CAS och disconnect tombstone, fail-closed retest, subprocess med isolerad profil och ignorerad SDK-output. Använder samma versionsval Modal 0.11.2 men verklig skrivskyddad listning av miljöer istället för getImageBuilderVersion som kan prioritera lokal profil. Officiell SDK-referens https://modal.com/docs/sdk/js/latest/Environment och versionsnotiser https://modal.com/docs/sdk/js/releases. Ingen sandbox eller livekonto i CI.


## DEV-009 – dispatcher och sandbox-referens

Original ZIP öppnad på nytt: SHA-256 ce395d6fe22ff1fb32692aa55a862e0a1dfcc71a7e7d7f7926fbcf4837e3f9a1. Ingen LICENSE-fil. Granskade service/src/jobs/dispatcher.ts, service/docs/dev-010-dispatcher.md och service/docs/dev-029-sandboxed-python.md. Återanvänder arkitekturmönster (atomisk claim, separat process, owner-token först efter claim, heartbeats, quarantine utan replay, isolerad network-block sandbox, verifierad överföring och cleanup). Ingen kopierad implementation, hemlighet, databas eller användardata. LEGO-controller använder befintlig låst Modal JS SDK 0.11.2 istället för ny Python SDK (ADR-007), men kör endast betrodd Python-renderer i sandboxen, ingen generell kodexekvering. Officiell SDK-reference https://modal.com/docs/sdk/js/latest/Sandbox och releases https://modal.com/docs/sdk/js/releases; exakt låst API verifieras genom TypeScript build. Ingen live Modal-körning.

## DEV-012A – owner statement (2026-12-01)
The repository owner explicitly states that they hold the copyright rights to Agent Workspace. Record this as an owner assertion for that named project, not independent legal verification or an assertion about third-party dependencies. Agent Workspace must not be silently equated with the separately named Blender Workspace reference ZIP. The prior source-reuse audit documents pattern-only reuse and no copied implementation/credentials from that ZIP, so no additional copied-code license issue was identified there. No new license for mcp-lego-renderer is selected, no external redistribution or release authorized by this statement.
