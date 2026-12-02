# Konfiguration – Coolify

Källa: compose.yaml, deploy/env.example och service/src/main.ts. Följ installation.md. Hemligheter visas aldrig i detta dokument. Alla exempelvärden måste ersättas med dina faktiska värden.

| Variabel | Värde/källa | Hemlig |
|---|---|---|
| LEGO_API_IMAGE | release-manifest.json images.api.digest | Nej |
| LEGO_DISPATCH_IMAGE | images.dispatcher.digest | Nej |
| LEGO_WORKER_IMAGE | images.renderer.digest | Nej |
| LEGO_RENDERER_SOURCE_SHA256 | rendererSourceSha256 | Nej |
| LEGO_LDRAW_SHA256 | ldrawSha256 | Nej |
| LEGO_STORAGE_PATH | befintlig privat bounded persistent mount/katalog, uid/gid 10001, mode 0700 | Nej |
| LEGO_STORAGE_CAP_BYTES | faktisk max filesystemkapacitet, pilot 17179869184 | Nej |
| DB_HOST | Databasens interna host eller IP (split-läge) | Nej |
| DB_PORT | Valfri, standard 5432 | Nej |
| DB_NAME | Dedikerad databas (split-läge) | Nej |
| DB_USER | Baslogin (split-läge) | Nej |
| DB_PASSWORD | Baslösenord, literal runtime secret | Ja |
| DB_SSLMODE | disable (standard, endast privat nät) eller verify-full | Nej |
| DB_MIGRATION_USER | Valfri, annars DB_USER | Nej |
| DB_MIGRATION_PASSWORD | Valfri, annars DB_PASSWORD om samma login | Ja |
| DB_DISPATCH_USER | Valfri, annars DB_USER | Nej |
| DB_DISPATCH_PASSWORD | Valfri, annars DB_PASSWORD om samma login | Ja |
| DATABASE_URL | Alternativ till alla DB_* värden. Standard även för migration/dispatcher | Ja |
| MIGRATION_DATABASE_URL | Valfri separat migrationsuppkoppling; annars DATABASE_URL | Ja |
| DISPATCH_DATABASE_URL | Valfri separat dispatcheruppkoppling; annars DATABASE_URL | Ja |
| PUBLIC_ORIGIN | https://din-domän, utan slutslash | Nej |
| GOOGLE_CLIENT_ID | Google web client | Nej |
| GOOGLE_CLIENT_SECRET | Google web client secret | Ja |
| GOOGLE_ALLOWED_EMAILS | kommaseparerade exakta verifierade mail, minst 1 | Personuppgift |
| OAUTH_ALLOWED_REDIRECT_URIS | exakta HTTPS callback-URI:er från MCP management, minst 1 | Nej |
| OAUTH_SIGNING_KEY | openssl genpkey -algorithm ED25519 -outform DER \| openssl base64 -A | Ja |
| MODAL_CREDENTIAL_ENCRYPTION_KEY | openssl rand -base64 32 | Ja |
| LEGO_NATIVE_ALLOWED_HOSTS | initialt tom, exakta verifierade filhostar senare | Nej |
| LEGO_TLS_PROXY_READY | 0 tills HTTPS-proxy verifierad, därefter 1 | Nej |
| LEGO_ENABLE_JOB_ADMISSION | 0 initialt | Nej |
| LEGO_ENABLE_MODAL_DISPATCH | 0 initialt | Nej |
| LEGO_MODAL_APP | lego-renderer, befintlig app hos användaren | Nej |
| COMPOSE_PROFILES | utelämnad initialt; dispatch först vid DEV-012C | Nej |

Google callback är PUBLIC_ORIGIN/auth/google/callback; MCP resource är PUBLIC_ORIGIN/mcp. Ingen wildcard i listor. Sessioner/grants återkallas vid ändrad normaliserad användar- eller redirectlista när API återskapas. Enbart container restart läser inte nya env-värden. Stoppa alla gamla repliker före ändring. Ändrad lista raderar inte modeller eller identiteter. Inga globala Modal-secrets, provider credentials eller GHCR write-token i Coolify. User tokens anges bara i privata settings/modal efter godkännande. Registry read-token för privata GHCR-images hanteras i registry configuration, inte som API-env.

GitHub Actions repository variables (inte Coolify): LEGO_RELEASE_SCOPE=owner-private-pilot, LEGO_PILOT_APPROVED=1 och LEGO_PILOT_APPROVED_REVISION=exakt godkänd main SHA först efter separat ägargodkännande enligt private-pilot-release.md. Ny commit kräver ny approval. GHCR push använder GITHUB_TOKEN endast i release job. 

Databas-URL:erna måste referera till samma host, port och databas, med faktiska PostgreSQL-inloggningar. Använd PostgreSQL 16 och direkt, autentiserad databasendpoint (inte en proxy som routar olika roller till olika databaser). URL-enkoda lösenord/användarnamn, använd verifierad TLS för extern server. Tillåtna URL-parametrar: sslmode, sslrootcert, sslcert, sslkey, application_name, connect_timeout. AUTH_DATABASE_URL och MODAL_DATABASE_URL är borttagna ur produktionskontraktet. Första migrationen binder faktiska databasroller i lego_config.role_binding; lösenordsbyte med oförändrad rollidentitet fungerar med uppdaterade secrets, byte av rollidentitet eller behörighetsprofil kräver separat kontrollerad offline-migrering av ACL/ägarskap. Se installation.md.

Välj exakt ett konfigurationsläge. I split-läge krävs DB_HOST, DB_NAME, DB_USER och DB_PASSWORD. DB_PORT och DB_SSLMODE har defaults; DB_SSLMODE tillåter disable eller verify-full (betrodd server-CA krävs). Om separat rollnamn skiljer sig från DB_USER krävs dess eget lösenord. Tomma overrides faller tillbaka till basuppgifterna. I URL-läge krävs DATABASE_URL; valfria URL-overrides fungerar som tidigare. Alla icke-tomma DB_* värden tillsammans med någon icke-tom URL avvisas. DB_* lösenord anges bokstavligt, utan URI-kodning; välj Is Literal? och runtime secret i Coolify. För Compose dotenv, använd enkelciterade värden för att hindra $-interpolation. Migrationscontainern validerar hela konfigurationen innan API startar, API får endast bascredentials och worker endast effektiva dispatcher-credentials. Visa aldrig docker compose config/inspect/env med verkliga hemligheter. Se https://coolify.io/docs/services/configuration/environment-variables och https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/.
