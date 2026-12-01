# Installation i Coolify – privat pilot

**Läs innan release:** [DEV-012A-verifiering](dev-012a-verification.md), [tredjepartsgranskning](../deploy/third-party.md), [konfiguration](configuration.md) och [driftsättning](deployment.md). Ingen skarp installation är verifierad i DEV-012A. Exemplen använder linux/amd64, en dedikerad PostgreSQL 16 och en API-instans. Värden som lego.example.se, databasnamn och sökvägar är exempel, inte tilldelade resurser.

## 1. Godkänn release och publicera
1. Kontrollera PR #1 och CI. Merga först efter verifierad releaseberedskap. Inga high/critical sårbarhetsfynd får kvarstå enligt releasegrinden; granska även övriga findings och source/notices enligt third-party.md. Säkerställ rättigheter till egen kod och fullständiga corresponding source-material för GPL/LGPL med flera. Repot är publikt och har för närvarande ingen deklarerad licens (GitHub repository metadata kontrollerad 2026-12-01). GHCR-paket har separat visibility; enligt GitHub är nya personliga paket privata som standard men kan ärva access från länkat repo. Kontrollera faktiska package settings och avgränsa åtkomst (Manage Actions access för detta repo, nödvändiga read-konton). Välj privat GHCR för pilot, inte public visibility. Actions permissions och befintliga package settings kunde inte läsas med tillgänglig connector; kontrollera dem manuellt. 
2. Kontrollera i GitHub repository Settings → Actions → General att Actions är tillåtet och att workflow kan använda packages:write och contents:write i det avsedda releasejobbet. Granska Settings → Secrets and variables → Actions → Variables. Först efter eget dokumenterat distributions- och säkerhetsgodkännande, sätt LEGO_DISTRIBUTION_APPROVED=1 och LEGO_DISTRIBUTION_APPROVED_REVISION=<exakt godkänd main commit SHA>. Se https://docs.github.com/en/packages/managing-github-packages-using-github-actions-workflows/publishing-and-installing-a-package-with-github-actions. Workflow använder kortlivad GITHUB_TOKEN, inte ett personligt write-token.
3. I GitHub Releases → Draft a new release, välj main-commit, tag exakt VERSION (första planerade v0.1.0), publicera manuellt. Bygg inte från PR-branch. Kontrollera workflow Release verified images, inklusive alla testgrindar och ny scanning. En release som har fel i Actions är inte klar.
4. Hämta release-manifest.json från release assets. Det ska innehålla tre images med digest (inte lokala image-ID), revision, rendererSourceSha256, ldrawSha256 och securityReportSha256. Kontrollera att revision är den godkända commiten. Om första GHCR-publiceringen ger denied eller ambiguous manifest status, utred package/repository access; skriv inte över taggen eller försvaga grinden. Vid partiell publicering, granska, skapa ny version enligt runbook. Inga credentials i release assets.

Distributionsunderlag från worker-CI och release-rebuild finns under deployment/distribution/ (distribution-report.json, faktiska notice-arkiv och exakta source-versioner). Följ source-förfarandet i third-party.md före godkännande; arkivera notices och motsvarande källkod varaktigt med åtkomst för mottagarna. CI-artefaktens retention räcker inte. Dokumentera den verifierade distributionsvägen i releaseinformationen. Ingen skarp release förrän ägaren godkänt detta och kontrollerat GHCR.

## 2. Förbered server och privat registry access
- Linux AMD64, Docker Compose v2 och Coolify. En HTTPS-domän, exempelvis lego.example.se, pekar på Coolify-servern. Endast mcp:3000 ska routas av proxy. Ingen separat offentlig host-port för PostgreSQL, dispatcher eller migration.
- För privat GHCR: skapa en PAT classic med minsta nödvändiga read:packages och kontoåtkomst till de tre paketen (ingen write/delete). Använd Coolifys registry-konfiguration för deployment-servern, eller logga in på servern i det Docker-användarkontext Coolify faktiskt använder, via docker login ghcr.io -u <github-user> --password-stdin. För in token utan kommandoradsargument eller shellhistorik. Kontrollera att båda API/dispatcher-digests går att pull:a. Dokumentation: https://coolify.io/docs/applications/builds/docker-registries och https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry. Lagra token i godkänd secret store, rotera den vid behov. Ge inga GHCR-secrets till Modal-sandboxen.
- Modal private image import är separat livegate: dagens fromRegistry-anrop har ingen explicit privat registry-secret. Verifiera godkänd importmekanism före DEV-012C; gör inte imaget publikt för att kringgå ett fel. Ingen Modal-credential krävs för DEV-012B.

## 3. PostgreSQL
Skapa en separat PostgreSQL 16-tjänst i Coolify eller använd en dedikerad extern server. Använd en dedikerad DB, exempelvis lego_renderer. Håll DB-port privat. Ge API/worker/migration åtkomst till rätt interna nät; om separat Coolify resource behöver extern Docker-nätverksanslutning, använd faktisk nätverksdefinition efter kontroll. Säkerställ verifierad TLS för extern DB och betrodd CA; lösa inte certifikatfel med rejectUnauthorized=false. Använd aldrig Blender Workspace-databasen eller samma databasroller.

Kör följande med psql som administratör i den nya databasen (provision.sql finns i releasens källkod):
    psql -v ON_ERROR_STOP=1 -d lego_renderer -f deploy/provision.sql

Om du arbetar i databasserverns terminal, överför skriptet till den terminalen eller kör samma SQL där. provision skapar fem roller en gång; granska befintliga roller före körning. Sätt fem olika lösenord med interaktiva psql-kommandon:
    \password lego_migrate
    \password lego_runtime
    \password lego_auth_runtime
    \password lego_modal_runtime
    \password lego_dispatch_runtime

Skapa säkra connection strings med korrekt URL-kodning för specialtecken. Exempel för extern TLS-server: postgresql://lego_runtime:<encoded-password>@<private-db-host>:5432/lego_renderer?sslmode=verify-full. Kontrollera certifikatkedja/hostnamn och exakt Node pg TLS-beteende; privat nät ersätter inte verifierad extern TLS. Migration är engångscontainer och använder enbart MIGRATION_DATABASE_URL. API använder enbart runtime/auth/Modal-roller. Dispatcher använder separat dispatch/Modal-roller. API får aldrig admin- eller migrations-URL.

## 4. Privat persistent lagringsyta
Provisionera ett **separat storleksbegränsat persistent filesystem** på Coolify-servern, exempelvis 16 GiB. Undvik att skapa katalog på vanlig root-disk eller använda okvoterad standardvolym: tjänsten kontrollerar faktiskt statfs-kapacitet. Skapa först mounten med din servers lagringsverktyg (inga destruktiva formatkommandon i denna guide). Exempel där /srv/lego-storage redan är den dedikerade mounten:
    findmnt -T /srv/lego-storage
    df -B1 /srv/lego-storage
    sudo install -d -o 10001 -g 10001 -m 0700 /srv/lego-storage/private
    stat -c '%u:%g %a %n' /srv/lego-storage/private

Verifiera mountens persistens vid omstart, nodev/nosuid/noexec och att inget annat projekt kan läsa den. LEGO_STORAGE_PATH=/srv/lego-storage/private; LEGO_STORAGE_CAP_BYTES=17179869184 för max 16 GiB, justera efter faktiskt vald capacity. API och worker vägrar starta vid större rapporterad capacity. Säkerhetskopiera privat och tillsammans med DB.

## 5. Google OAuth och nycklar
1. I Google Cloud Console skapa eller välj projekt, konfigurera Google Auth Platform (Branding, Audience, Data Access), för privat pilot välj lämplig audience/test users och lägg till de faktiska pilotkontona. Appen använder bara openid och email. Testläge och verifieringskrav styrs av Google; kontrollera aktuell konsol. Se https://developers.google.com/identity/openid-connect/openid-connect och https://developers.google.com/identity/protocols/oauth2/web-server.
2. Skapa OAuth client av typen Web application. Authorized redirect URI exakt: https://lego.example.se/auth/google/callback (använd faktisk domän). Google client ID/secret förs direkt till Coolify. Detta är inte ChatGPT:s callback. 
3. Generera två separata hemligheter lokalt på Mac eller server med OpenSSL (kopiera output direkt till secret store, dela inte i chatt, Git, screenshots eller loggar):
    openssl genpkey -algorithm ED25519 -outform DER | openssl base64 -A
    openssl rand -base64 32
Första värdet är OAUTH_SIGNING_KEY; andra är MODAL_CREDENTIAL_ENCRYPTION_KEY. Båda krävs vid API-start, även utan anslutet Modal-konto. Använd separata nya nycklar, inte från Blender. Kontrollera att din OpenSSL-version stöder Ed25519 och att utdata är enradig base64. Spara krypterad backup separat.
4. GOOGLE_ALLOWED_EMAILS är verifierade exakta adresser separerade med komma (max 128). Börja med bara ditt eget konto. OAUTH_ALLOWED_REDIRECT_URIS är exakta HTTPS redirect-URI:er från ChatGPT MCP management, inte Google-callback. Servern annonserar RFC 9207 issuer och returnerar iss i success/denial. OpenAI beskriver den stabila URI:n https://chatgpt.com/connector_platform_oauth_redirect för kompatibla servrar; använd den exakt om klientens management visar den, annars callback-ID-specifik URI som visas. Inga wildcard. Se https://developers.openai.com/plugins/build/auth. DCR med public client, PKCE S256; inte CIMD. Om ChatGPT ber om annan registreringsmetod verifiera live innan du ändrar kontraktet. 
5. Sätt först LEGO_NATIVE_ALLOWED_HOSTS tomt: native hämtning avstängd, text/base64 kan användas enligt befintligt MCP-kontrakt. Aktivera bara faktiskt verifierade exakta HTTPS filhostar efter livekontroll. Skicka inte signed URLs i loggar.

## 6. Skapa Coolify-resurs
- Skapa nytt project/environment och Docker Compose application från repo eller klistra in releasens compose.yaml i en Compose-resource. Använd exakt releasefil, inte en flytande main efter release. Avaktivera auto-deploy; inga build: direkt i Coolify. Kontrollera Coolifys Deployable Compose efter normalisering: migration completed_successfully, mcp readiness, read-only/nonroot, bind mount, dispatch profile, inga host ports, inget automatiskt privileged/root. Se https://coolify.io/docs/applications/builds/docker-compose och https://coolify.io/docs/services/configuration/docker-compose.
- Fyll miljövariabler enligt configuration.md och deploy/env.example. Image-värden kommer från release-manifest.json: LEGO_API_IMAGE=images.api.digest, LEGO_DISPATCH_IMAGE=images.dispatcher.digest, LEGO_WORKER_IMAGE=images.renderer.digest, LEGO_RENDERER_SOURCE_SHA256=rendererSourceSha256, LEGO_LDRAW_SHA256=ldrawSha256. Bokstavliga exempelvärden är inte giltiga digest-URI:er. Markera DB URLs, OAuth client secret, signer- och krypteringsnycklar som secrets/runtime only. Använd inte build variables för hemligheter.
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
Fyll i faktisk release SHA/digests, CI-länkar, scanner-rapport, licens/source evidence, Coolify version, Google/MCP/filtest och beslut. DEV-012A är förberedelse, inte bevis på att någon liveinstallation eller release utförts.
