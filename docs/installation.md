# Installation i Coolify – privat pilot

**Läs innan release:** [DEV-012A-verifiering](dev-012a-verification.md), [tredjepartsgranskning](../deploy/third-party.md), [konfiguration](configuration.md) och [driftsättning](deployment.md). Ingen skarp installation är verifierad i DEV-012A. Exemplen använder linux/amd64, en dedikerad PostgreSQL 16 och en API-instans. Värden som lego.example.se, databasnamn och sökvägar är exempel, inte tilldelade resurser.

## 1. Publicera en verifierad release för den privata pilotinstallationen

Följ [releaseguiden](private-pilot-release.md). Ägaren publicerar en ny oanvänd stabil tag på grön main efter separat beslut. Före image-push verifierar workflowet versionsbundna källreferenser och aktuella notices, publicerar THIRD-PARTY-SOURCES.md, third-party-notices.tar.gz och public-source-index.json och verifierar release-assetsens SHA-256. Inga tredjepartskällarkiv genereras; ägaren ansvarar för faktisk motsvarande källåtkomst enligt releaseguiden. Därefter pushas tre versionerade images med verifierad registry-digest. Kontrollera att workflowet är grönt och att release-manifest.json och public-source-index.json finns. Ändra därefter de tre GHCR-paketens synlighet till Public första gången (se releaseguiden). Detta godkänner distribution av images, inte någon allmän licens för egen kod. Ägarens pilot, Google OAuth, allowlist och databas-/filisolering är oförändrade.

## 2. Förbered server och privat registry access
- Linux AMD64, Docker Compose v2 och Coolify. En HTTPS-domän, exempelvis lego.example.se, pekar på Coolify-servern. Endast mcp:3000 ska routas av proxy. Ingen separat offentlig host-port för PostgreSQL, dispatcher eller migration.
- Publika GHCR-images hämtas anonymt. Ingen PAT, registry-secret eller docker login behövs på Coolify-servern. Kontrollera att alla tre versionstaggar går att läsa anonymt och att de matchar release-manifest.json. Om paket fortfarande är privata, ändra synlighet först efter fullständig godkänd käll-/noticerelease. GitHub ändrar inte tillbaka public till private; gör detta medvetet.
- Modal kan hämta den publika renderer-imagen med dess digest. Faktisk import och debiterad renderingskörning kräver fortsatt separat DEV-012C-godkännande. Ingen Modal-credential eller kostnad för DEV-012B.

## 3. PostgreSQL – enkel installation (rekommenderad för privat pilot)

Använd en dedikerad PostgreSQL 16-databas, exempelvis lego_renderer. Håll DB-port privat. Ge migration/API/dispatcher åtkomst till samma interna DB-endpoint. För extern DB, verifiera TLS och certifikatkedja. Återanvänd aldrig en annan tjänsts databas eller roller.

**Skapa en databas och en begränsad PostgreSQL-inloggning som äger databasen.** Om det redan finns en sådan användare i Coolify behöver du inte skapa fler. Kontrollera att den inte är superuser, har BYPASSRLS, CREATEROLE, CREATEDB, REPLICATION eller medlemskap i privilegierade roller. Observera att POSTGRES_USER i den officiella postgres-imagen normalt skapas som superuser vid initdb; använd inte den administrativa inloggningen i applikationen. Om du behöver skapa en separat login kan DB-administratören köra följande via psql (namn är exempel; inte automatiserad app-provisionering):

    CREATE ROLE lego LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION NOINHERIT;
    \password lego
    CREATE DATABASE lego_renderer OWNER lego;
    REVOKE ALL ON DATABASE lego_renderer FROM PUBLIC;

I Coolify, välj Environment Variables och ange separata runtime-variabler (exempel):

    DB_HOST=postgres
    DB_PORT=5432
    DB_NAME=lego_renderer
    DB_USER=lego
    DB_PASSWORD=<ditt lösenord>
    DB_SSLMODE=disable

DB_PORT kan utelämnas (5432). DB_SSLMODE=disable är endast för betrott privat nät; vid extern server använd verify-full och verifiera certifikatkedja/hostnamn. Markera DB_PASSWORD och eventuella separata roll-lösenord som hemliga, runtime only och **Is Literal?** (eller motsvarande literal-interpolation i din Coolify-version). Ange själva lösenordet, inte URL-kodad text. Coolifys Developer view stöder # coolify: literal enligt aktuell dokumentation. I vanlig Docker Compose .env används enkelcitat för bokstavliga värden, exempelvis DB_PASSWORD='fake-$demo@:/?#%2F'. Citattecken tillhör filformatet och ska inte läggas till själva värdet i Coolifys individuella fält. Se https://coolify.io/docs/services/configuration/environment-variables och https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/. Testa faktisk literal-hantering i din Coolify-version före drift; skriv inte ut docker compose config eller container-env med riktiga hemligheter.

Lämna DB_MIGRATION_USER, DB_MIGRATION_PASSWORD, DB_DISPATCH_USER och DB_DISPATCH_PASSWORD tomma. Som alternativ stöds tidigare DATABASE_URL=postgresql://lego:<encoded-password>@<private-db-host>:5432/lego_renderer (för extern TLS: ?sslmode=verify-full). I URL-läget måste alla DB_* värden vara tomma/utelämnade. I split-läget måste alla tre URL-variabler vara tomma/utelämnade; blandning avvisas i migrationsgrinden. Ingen separat provision.sql behövs. Tabellen/schema skapas och uppgraderas automatiskt av migrate-containern innan API får starta; varje migration är transaktionell, låst och checksummeverifierad. Migrationen skapar inte inloggningar och hanterar inte lösenord. Samma roll äger tabeller och kör tjänsten: forced RLS och explicit ägarkontroll kvarstår vid normal körning, men tabellägaren kan ändra eller avaktivera RLS. Detta är inte likvärdigt med separerade rättigheter och rekommenderas endast för avgränsad egen pilot.

### Valfritt: separerade inloggningar för härdad drift

Två användare: en dedikerad migreringslogin med schema-CREATE/ägarskap och en runtime-login. Ange DB_MIGRATION_USER och DB_MIGRATION_PASSWORD separat, låt dispatch använda basuppgifterna. Tre användare: kör exempelvis deploy/provision.sql en gång som DB-admin i en ny databas:

    psql -v ON_ERROR_STOP=1 -d lego_renderer -f deploy/provision.sql
    \password lego_migrate
    \password lego_runtime
    \password lego_dispatch_runtime

Välj faktiska rollnamn fritt; skriptet använder endast exempel. Ge migration CREATE i databasen och alla tre CONNECT; inga medlemskap mellan distinkta roller. Ange DB_MIGRATION_USER/DB_MIGRATION_PASSWORD och DB_DISPATCH_USER/DB_DISPATCH_PASSWORD som tillägg till basuppgifterna; ett annat användarnamn kräver eget lösenord. Eller använd de tre tidigare URL-variablerna, utan DB_* värden. API får bara sina egna credentials, worker bara sina egna effektiva credentials; migrate får även runtime/dispatcher-uppgifterna för att verifiera identiteter och lägga rätt grants. Samma databas-endpoint för alla. Dispatcher har inte OAuth-tabellåtkomst eller skrivrätt till Modal-konton när den är en separat icke-ägande login. Välj profil före första installationen; ändra inte rollnamn på en befintlig DB genom att bara byta URL. Versionsuppgraderingar med oförändrade roller hanteras automatiskt; rollbyte och eventuell tidigare prerelease-databas med den gamla femrollsmodellen kräver särskild offline-ACL/ägarskapsmigrering, alternativt ny tom pilot-DB. Befintlig pilotdatabas ska inte ersättas eller bindas om vid imageuppgradering; faktisk driftstatus verifieras av operatören.

## 4. Privat persistent lagringsyta

Ny installation: ingen manuell katalog, mount eller lagringsvariabel krävs. Compose skapar en egen named volume `artifacts` på `/private` som delas av mcp och job-worker. Docker fyller den nya volymen från imagets katalog (UID/GID 10001, mode 0700); kontrollera detta i verklig Coolify. Ingen delning med Blender Workspace, ingen offentlig filserver. Standard `LEGO_STORAGE_MAX_BYTES=2147483648` (2 GiB logiska filbytes inklusive orphans/staging), `LEGO_STORAGE_MIN_FREE_BYTES=268435456` (256 MiB fysisk ledig-diskreserv). Båda valfria; 384 MiB per ägare kvar. Kontroll vid varje ny skrivning och minst 1024 lediga inodes där filsystemet rapporterar inodes. Läsning/radering/retention fungerar även när ny skrivning blockeras. Detta är inte en fysisk hostkvot. Övervaka hostens disk/inodes, håll andra projekt separata, säkerhetskopiera DB + volym + nycklar. Standard local-driver kan inte reservera fysisk plats. Vid behov av hård isolering, använd separat kvoterad underliggande Docker-lagring.

**Befintlig installation: stoppa före byte av Compose.** Ny volym innehåller inte gamla bind-data. Använd en ny publicerad image-version som innehåller DEV-012B-STORAGE-SIMPLIFY-01; använd inte äldre tagg med nya Compose-filen. Behåll tidigare tagg, Compose-revision, bind-katalog och nycklar tills migreringen är godkänd. Följ den offline-procedur som dokumenteras i [deployment.md](deployment.md#offline-migrering-från-bind-till-named-volume). Ingen automatisk flytt/radering. Vid en helt ny installation med tom DB behövs ingen migrering.

## 5. Google OAuth och nycklar
1. I Google Cloud Console skapa eller välj projekt, konfigurera Google Auth Platform (Branding, Audience, Data Access), för privat pilot välj lämplig audience/test users och lägg till de faktiska pilotkontona. Appen använder bara openid och email. Testläge och verifieringskrav styrs av Google; kontrollera aktuell konsol. Se https://developers.google.com/identity/openid-connect/openid-connect och https://developers.google.com/identity/protocols/oauth2/web-server.
2. Skapa OAuth client av typen Web application. Authorized redirect URI exakt: https://lego.example.se/auth/google/callback (använd faktisk domän). Google client ID/secret förs direkt till Coolify. Detta är inte ChatGPT:s callback. 
3. Generera två separata hemligheter lokalt på Mac eller server med OpenSSL (kopiera output direkt till secret store, dela inte i chatt, Git, screenshots eller loggar):
    openssl genpkey -algorithm ED25519 -outform DER | openssl base64 -A
    openssl rand -base64 32
Första värdet är OAUTH_SIGNING_KEY; andra är MODAL_CREDENTIAL_ENCRYPTION_KEY. Båda krävs vid API-start, även utan anslutet Modal-konto. Använd separata nya nycklar, inte från Blender. Kontrollera att din OpenSSL-version stöder Ed25519 och att utdata är enradig base64. Spara krypterad backup separat.
4. GOOGLE_ALLOWED_EMAILS är verifierade exakta adresser separerade med komma (max 128). För den ägarbegränsade piloten: endast ditt eget konto. Sätt `OAUTH_ALLOWED_REDIRECT_URIS=https://chatgpt.com` för att tillåta dynamisk registrering av HTTPS callback-URI:er på exakt den originen (utan avslutande `/`). Alternativt ange en eller flera exakta callback-URI:er från MCP management, t.ex. `https://chatgpt.com/connector_platform_oauth_redirect`, för striktare policy. Kommaseparerade regler får blandas. En URL med `/` är exakt, även rot-URL:n. Ingen wildcard, andra portar eller subdomäner matchar automatiskt. Origin-regeln innebär förtroende för alla godtagbara callback-sökvägar på den originen; välj exakt callback om möjligt. Vid DCR sparas fortfarande den fullständiga URI:n, som måste matcha exakt vid auktorisering och kodutbyte (PKCE S256). Servern annonserar RFC 9207 issuer. Google-callbacken i steg 2 ändras inte. Stoppa gamla repliker före policyändring, återskapa API och logga in på nytt; ändrad allowlist återkallar sessioner och grants. Se https://developers.openai.com/plugins/build/auth.
5. Sätt först LEGO_NATIVE_ALLOWED_HOSTS tomt: native hämtning avstängd, text/base64 kan användas enligt befintligt MCP-kontrakt. Aktivera bara faktiskt verifierade exakta HTTPS filhostar efter livekontroll. Skicka inte signed URLs i loggar.

## 6. Skapa Coolify-resurs

**Compose-kompatibilitet:** enkel named-volume-syntax som i Blender Workspace, utan host-path interpolation eller YAML-alias. Kontrollera Deployable Compose innan start: båda tjänsterna ska referera till samma privata namngivna volym, target /private. Kontrollera även att migration gate, nonroot/read-only, healthcheck och dispatch-profil bevaras. Förväxla inte den nya volymen med en eventuell tidigare bind mount; vid uppgradering måste offline-migrering vara klar före API-start. CI verifierar Docker Compose, inte din lokala Coolify-version.

- Skapa nytt project/environment och en Git-baserad Docker Compose application från https://github.com/erland/mcp-lego-renderer, branch main, compose.yaml. Stäng av auto-deploy/webhook. Inga builds i Coolify. Kontrollera Coolifys Deployable Compose efter normalisering: migration completed_successfully, mcp readiness, read-only/nonroot, named volume, dispatch profile, inga host ports, inget automatiskt privileged/root. Se https://coolify.io/docs/applications/builds/docker-compose.
- Ange LEGO_VERSION=<faktisk publicerad version som innehåller DEV-012B-STORAGE-SIMPLIFY-01> (välj först efter godkänd release). API, migration och dispatcher använder samma versionstag. Lämna LEGO_API_IMAGE, LEGO_DISPATCH_IMAGE, LEGO_WORKER_IMAGE, LEGO_RENDERER_SOURCE_SHA256 och LEGO_LDRAW_SHA256 tomma vid normal installation. Vid aktiv admission/dispatch hämtar tjänsterna den publicerade release-manifest.json en gång vid startup, kontrollerar version, inbyggd Git-revision och förväntat registry/repository och binder renderer-digest samt käll-/bibliotekshash till jobbet. Fyll övriga miljövariabler enligt configuration.md och deploy/env.example. Markera DB-lösenord/URL, OAuth-secret, signer- och krypteringsnycklar som runtime secrets.
- Tilldela endast mcp (port 3000) den valda HTTPS-domänen. Konfigurera TLS proxy, bevara exakt Host, maskera query-string OAuth-koder och signed URLs, inga request-body logs. Kontrollera att Coolify inte exponerar interna tjänster. Sätt LEGO_TLS_PROXY_READY=1 först när konfigurationen är verifierad.
- Initialt: LEGO_ENABLE_JOB_ADMISSION=0, LEGO_ENABLE_MODAL_DISPATCH=0, inget COMPOSE_PROFILES=dispatch. Om Coolify ändå försöker starta worker, vägrar entrypoint när enable=0; rätta profilhanteringen. Sätt inte globalt MODAL_TOKEN_ID eller MODAL_TOKEN_SECRET. Ingen Modal-verifiering eller kostnad för att starta API. Migrationsimage behövs även utan worker.
- Starta deployment, kontrollera migrate exit 0 och mcp healthy. Vid fel, läs redigerade loggar och docs/operations.md; dela inga secrets. Använd aldrig omigration med superuser som genväg. Om Coolify inte respekterar migrationsgrinden: stoppa och rätta före drift.

## 7. Första verifieringen utan Modal (DEV-012B)
    curl --fail --silent https://lego.example.se/healthz
    curl --fail --silent https://lego.example.se/readyz
    curl --fail --silent https://lego.example.se/.well-known/oauth-authorization-server
    curl --fail --silent https://lego.example.se/.well-known/oauth-protected-resource/mcp

Förväntat healthz status ok, readyz status ready. Metadata issuer exakt PUBLIC_ORIGIN, resource exakt PUBLIC_ORIGIN/mcp, scopes lego:read och lego:write, S256 och RFC 9207. Anrop till MCP utan token ska ge 401 med WWW-Authenticate (använd POST med korrekt JSON-RPC, Content-Type application/json och Accept application/json,text/event-stream).

Öppna /settings i webbläsaren. Logga in med en allowlistad Google-adress. Öppna /portal. Kontrollera att otillåtet konto nekas och obehörig nedladdning inte fungerar. Skapa MCP-anslutning i ChatGPT:s hantering för privata/custom plugins där funktionen är tillgänglig: URL https://lego.example.se/mcp, OAuth, följ aktuell redirect i management UI. Logga in, godkänn scopes, kör lego_check_renderer och lego_get_quota. Inga jobb ska kunna köas. Ladda upp ett litet MPD/LDR-exempel som text, lista modeller, kontrollera delantal, ladda ned original i privat session, radera testmodell efter bekräftelse. Testa två tillåtna konton om möjligt och bevisa ägarisolering. Native filtest kräver separat host allowlist enligt steg 5. Kontrollera omstart, readiness, filer och en ändrad allowlist: alla gamla sessioner/refresh grants ogiltiga, kvarvarande användare kan logga in på nytt. Se operations.md. Ingen ny PNG/PDF ska skapas när admission=0. Spara icke-känslig evidens och versionsinformation.

## 8. Senare Modal-aktivering (DEV-012C, separat godkännande)
Efter godkänd DEV-012B och uttryckligt godkännande av eventuell debitering: verifiera image import/registry access och workspace permissions, sätt samma release digest/hashes, be användaren ansluta eget konto via /settings/modal. Verifieringen listar miljöer skrivskyddat; inga gemensamma Modal-token. Befintlig Modal-app lego-renderer i ägarens workspace krävs. Aktivera dispatch profile och båda enable-flaggorna först när förutsättningar verifierats. Genomför ett explicit kostnadsgodkänt jobb, kontrollera verklig PNG/PDF, cleanup, ägarens billing och säker cancellation. Avbryt vid osäkerhet. Testa inte flera jobb automatiskt. Kvoter är inte ett monetärt tak. Följ docs/deployment.md för backup, recovery och rollback.

## Godkännande
Fyll i faktisk release SHA/digests, CI-länkar, scanner-rapport, publika image-taggar och digests, ägarens bedömning av tillämpliga licensvillkor, Coolify version, Google/MCP/filtest och beslut. DEV-012A är förberedelse, inte bevis på att någon liveinstallation eller release utförts.

Efter DEV-012B-WEB-UI-01: öppna `/` för startsidan. Testa `lego_get_model_source` för tidigare sparad modell och jämför exakt UTF-8 bytes/SHA-256. Öppna privat download-länk i ny extern browser-session; Google-login ska återgå till samma fil. Om embedded ChatGPT-browser förlorar sessionen, använd Safari eller annan extern browser. Testa att fel ägare inte kan läsa och att oautentiserade API-anrop får 401. Admission/dispatch förblir avstängda tills separat DEV-012C-godkännande. Se docs/dev-012b-live-verification.md.

Efter DEV-012B-DOWNLOAD-01: kontrollera proxy/CDN/APM-loggpolicy enligt operations.md innan signerade länkar används i drift. Befintlig signing key härleder separat download-HMAC; inga extra secrets eller migrations behövs. När ägaren uttryckligen begär en nedladdning, anropa lego_get_download_link(kind,id), öppna länken i en ny anonym browser utan Google-login, verifiera SHA-256. Testa expiry/återkallelse och att rå query-token inte lagras i accessloggar. Inga nya renderingsjobb behövs för att testa originalmodellen. Admission/dispatch förblir avstängda.

DEV-012C-REPAIR-01: ny migration 008_dispatch_diagnostics.sql utökar enbart felkodskontrollen. Stoppa tidigare worker och ta backup före uppdatering; ordinarie migrate-gate sköter migration, samma LEGO_VERSION på API/dispatcher. LEGO_MODAL_APP förmedlas nu till båda containrarna; behåll samma värde (default lego-renderer) och rätt Modal workspace/default environment. Kör lego_check_modal_app medan admission/dispatch fortfarande är avstängda, åtgärda eventuellt MODAL_APP_UNAVAILABLE innan nästa explicit kostnadsgodkända försök. Appen skapas inte automatiskt. Ingen ny secret, global Modal-credential eller ny env-variabel krävs. Kontrollera worker-logg efter start; om jobb misslyckas, dela endast fasta stage/code/duration/jobId, inte råa credentials eller signerade länkar. Spara testmodell.

DEV-012C-REPAIR-02: det tidigare kravet på manuellt skapad app ersätts av get-or-create. Ingen ny miljövariabel eller migration. Efter ny version, med admission/dispatch av, kan ägaren uttryckligen anropa lego_ensure_modal_app med confirmCreate:true, sedan lego_check_modal_app. Alternativt skapas appen automatiskt vid ett nytt uttryckligen kostnadsgodkänt jobb. Appens namn och personliga Modal-workspace oförändrade; inga globala tokens. Separat liveacceptans behövs.

DEV-012C-REPAIR-03: uppdatera samtliga images via samma nya publicerade LEGO_VERSION/release-manifest. Worker-helper och dispatcher ändras tillsammans; blanda inte gamla och nya digestreferenser. Ingen ny env eller migration. Efter CI och separat godkännande av kostnad, ett enda nytt 512x512 iso-jobb på befintlig testmodell. Tidigare failed job återspelas inte.

## Uppgradering efter IMP-001
Följ [IMP-001F2](imp-001f-live-plan.md) för den befintliga piloten: separat releasebeslut, dränering och backup, ny verifierad LEGO_VERSION, Compose reload och inaktiv start. Ingen ny migration, ingen ny nyckel eller ny volym enbart för optimeringen. Aktivera admission/dispatch först efter ägarens godkännande. Konfigurerbar LEGO_MAX_DAILY_JOBS default 10, 1–1000, behåll eller välj uttryckligen ett värde. Ändra inte kvoter automatiskt.
