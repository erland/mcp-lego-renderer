# Konfiguration – Coolify

Källa: compose.yaml, deploy/env.example och service/src/main.ts. Följ installation.md. Hemligheter visas aldrig i detta dokument. Alla exempelvärden måste ersättas med dina faktiska värden.

| Variabel | Värde/källa | Hemlig |
|---|---|---|
| LEGO_VERSION | Normal drift: publicerad release-tag, version som innehåller storage v2 | Nej |
| LEGO_API_IMAGE | Valfri exakt digest/CI-override; lämna tom vid normal versionstag | Nej |
| LEGO_DISPATCH_IMAGE | Valfri exakt digest/CI-override; lämna tom vid normal versionstag | Nej |
| LEGO_WORKER_IMAGE | Endast manuellt offline/recovery-läge utan LEGO_VERSION | Nej |
| LEGO_RENDERER_SOURCE_SHA256 | Endast manuellt offline/recovery-läge utan LEGO_VERSION | Nej |
| LEGO_LDRAW_SHA256 | Endast manuellt offline/recovery-läge utan LEGO_VERSION | Nej |
| LEGO_STORAGE_MAX_BYTES | valfri global logisk lagringsbudget, standard 2147483648 (2 GiB) | Nej |
| LEGO_STORAGE_MIN_FREE_BYTES | valfri fysisk ledig-diskreserv, standard 268435456 (256 MiB) | Nej |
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
| OAUTH_ALLOWED_REDIRECT_URIS | kommaseparerade HTTPS-origin utan avslutande snedstreck (t.ex. `https://chatgpt.com`) och/eller exakta callback-URI:er, minst 1 och högst 32 | Nej |
| OAUTH_SIGNING_KEY | openssl genpkey -algorithm ED25519 -outform DER \| openssl base64 -A | Ja |
| MODAL_CREDENTIAL_ENCRYPTION_KEY | openssl rand -base64 32 | Ja |
| LEGO_NATIVE_ALLOWED_HOSTS | initialt tom, exakta verifierade filhostar senare | Nej |
| LEGO_TLS_PROXY_READY | 0 tills HTTPS-proxy verifierad, därefter 1 | Nej |
| LEGO_ALLOW_LEGACY_RESET | 0 (default), 1 endast uttryckligt godkänd engångsreset precis före migration 009 på exakt 001–008; kräver båda enable-flaggor 0, offline/backup/providerkontroll | Nej |
| LEGO_ENABLE_JOB_ADMISSION | 0 initialt | Nej |
| LEGO_MAX_DAILY_JOBS | Valfri jobbkvot per ägare under rullande 24 timmar; standard 10, heltal 1–1000 | Nej |
| LEGO_ENABLE_MODAL_DISPATCH | 0 initialt | Nej |
| LEGO_MODAL_APP | lego-renderer, befintlig app hos användaren | Nej |
| COMPOSE_PROFILES | utelämnad initialt; dispatch först vid DEV-012C | Nej |

Google callback är PUBLIC_ORIGIN/auth/google/callback; MCP resource är PUBLIC_ORIGIN/mcp. Ingen wildcard i listor. En origin-regel tillåter enbart säkra kanoniska HTTPS-URI:er på exakt samma scheme/host/port; en full URI (inklusive `/`) är en exakt regel. DCR lagrar exakt klient-URI och auktorisering/kodutbyte matchar den exakt; policykontroll kvarstår även vid consent och token. Origin-regler breddar förtroendet för den aktuella domänens sökvägar, inklusive eventuella öppna redirects. Använd full URI för striktare policy. Sessioner/grants återkallas vid ändrad normaliserad användar- eller redirectlista när API återskapas. Enbart container restart läser inte nya env-värden. Stoppa alla gamla repliker före ändring. Ändrad lista raderar inte modeller eller identiteter. Inga globala Modal-secrets, provider credentials eller GHCR write-token i Coolify. User tokens anges bara i privata settings/modal efter godkännande. Publika GHCR-images kräver ingen registry read-token.

GitHub Actions: inga manuella releasevariabler behövs. Publicerad release från ägarkontot eller ägarens manuella Run workflow från main är releasegodkännandet; taggen styr version och byggd revision. GHCR push använder GITHUB_TOKEN endast i releasejobbet. Se private-pilot-release.md. Före image-push krävs verifierad källåtkomst och aktuella källreferenser/notices; ingen tredjepartskällkodspaketering. Se private-pilot-release.md.

Databas-URL:erna måste referera till samma host, port och databas, med faktiska PostgreSQL-inloggningar. Använd PostgreSQL 16 och direkt, autentiserad databasendpoint (inte en proxy som routar olika roller till olika databaser). URL-enkoda lösenord/användarnamn, använd verifierad TLS för extern server. Tillåtna URL-parametrar: sslmode, sslrootcert, sslcert, sslkey, application_name, connect_timeout. AUTH_DATABASE_URL och MODAL_DATABASE_URL är borttagna ur produktionskontraktet. Första migrationen binder faktiska databasroller i lego_config.role_binding; lösenordsbyte med oförändrad rollidentitet fungerar med uppdaterade secrets, byte av rollidentitet eller behörighetsprofil kräver separat kontrollerad offline-migrering av ACL/ägarskap. Se installation.md.

Välj exakt ett konfigurationsläge. I split-läge krävs DB_HOST, DB_NAME, DB_USER och DB_PASSWORD. DB_PORT och DB_SSLMODE har defaults; DB_SSLMODE tillåter disable eller verify-full (betrodd server-CA krävs). Om separat rollnamn skiljer sig från DB_USER krävs dess eget lösenord. Tomma overrides faller tillbaka till basuppgifterna. I URL-läge krävs DATABASE_URL; valfria URL-overrides fungerar som tidigare. Alla icke-tomma DB_* värden tillsammans med någon icke-tom URL avvisas. DB_* lösenord anges bokstavligt, utan URI-kodning; välj Is Literal? och runtime secret i Coolify. För Compose dotenv, använd enkelciterade värden för att hindra $-interpolation. Migrationscontainern validerar hela konfigurationen innan API startar, API får endast bascredentials och worker endast effektiva dispatcher-credentials. Visa aldrig docker compose config/inspect/env med verkliga hemligheter. Se https://coolify.io/docs/services/configuration/environment-variables och https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/.

Normal drift använder compose.yaml från main och en enda LEGO_VERSION. Ingen latest. Behåll auto-deploy av; verifiera Compose-kompatibilitet vid nya versionskrav. Vid aktiverad rendering hämtas den versionerade offentliga release-manifest.json från GitHub utan credentials (15 s timeout, max 64 KiB); fel eller versions-/revisionsmismatch blockerar startup. Jobb behåller digest och renderer-/LDraw-kontrollsummor. Egress till GitHubs release-asset-CDN krävs då. Vid avstängd admission/dispatch hämtas inte metadata. Manuellt offline-läge: utan LEGO_VERSION, ange samtliga image-referenser och exakta renderer-hashar. Ingen blandning av automatisk och manuell renderer-metadata.

Storage v2: `LEGO_STORAGE_PATH` och `LEGO_STORAGE_CAP_BYTES` används inte längre. Båda nya bytevärdena måste vara heltal 64 MiB–1 TiB; tomma värden använder default. Samma inställningar för båda tjänsterna. Applikationsbudgeten är inte en hård filesystemkvot. Följ offline-migrering för tidigare installationer och använd en kompatibel publicerad release.

DEV-012C-REPAIR-01: befintlig LEGO_MODAL_APP förs vidare till både MCP/API och job-worker. Samma default (lego-renderer) och SDK-defaultmiljö används för read-only lookup och dispatch. Appkontroll görs även när admission är avstängd, ingen compute eller app creation. Inga nya miljövariabler; startup validerar appnamnets format.

DEV-012C-REPAIR-02: LEGO_MODAL_APP är fortfarande samma konfigurerade namn i API/worker. Skapning vid explicit lego_ensure_modal_app eller godkänt nytt jobb via SDK createIfMissing:true. Vid ren statuskontroll, credential-verifiering eller startup skapas inget. Ingen ny variabel.


### Konfigurerbar jobbkvot (DEV-012C-QUOTA-01)
Med en publicerad version som innehåller ändringen: ladda om Compose från main i Coolify, sätt t.ex. `LEGO_MAX_DAILY_JOBS=50` som runtime-miljövariabel och återskapa API-containern så den läser värdet. En vanlig containerrestart läser inte nya miljövariabler. Utelämnad/tom variabel ger 10. Endast kanoniska decimala heltal 1–1000 tillåts; ogiltigt icke-tomt värde stoppar API-start även om admission är avstängd. Ingen ny secret, migration eller dispatcherinställning; bara API reserverar jobb. Kontrollera `lego_get_quota.limits.jobsPer24h`. Samma värde används för render och instructions. Ändring påverkar nya reservationer mot befintlig rullande 24h-historik (även failed/cancelled), inte redan beställda jobb; befintlig idempotensreceipt förbrukar ingen ny kvot. En aktiv/oklar körning per ägare, lagringskvoter, explicit kostnadsgodkännande, releasebindning och no-replay kvar. Höjning kan öka möjlig Modal-kostnad men startar inget jobb. Dränera/avbryt äldre köade jobb före versionsbyte enligt installation.md. Ingen omstart av redan påbörjad/osäker körning.
