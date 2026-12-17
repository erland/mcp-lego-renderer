# MCP-kontrakt

MCP v2 för CHANGE-001 är implementerat och tekniskt verifierat i C1/C2, se aktuell v2-sektion nedan. V1-avsnitt är historisk referens; modellidentitet, modellverktyg, retention och download kind ersätts av v2. OAuth-, renderings- och säkerhetskrav kvar. Portalens D–F är implementerade och tekniskt verifierade; G samlad teknisk acceptans verifierad i PR #50. Privat cookie-session /preview/version/:id och /preview/artifact/:id, inga signerade preview-token. Se F och G i change-001-model-library.md. Ingen mellanrelease eller v1-kompatibilitet krävs.

## V1 – historiskt kontrakt
Scope-namn: `lego:read`, `lego:write`. Separat OAuth-resurs `/mcp`. Använd serverhärledd ägare, aldrig owner i arguments. Jobbverktyg märks muterande; fetch/status read-only.

| Verktyg | In | Ut |
|---|---|---|
| lego_check_renderer | — | backend/version/capabilities, ingen Modal-start |
| lego_modal_status | — | connected/verified/settingsUrl, inga nycklar |
| lego_upload_model | name, exakt en av text, native file, base64 | modelId, SHA-256, parts/steps, validation |
| lego_get_model | modelId | metadata, diagnostik, downloadPath |
| lego_get_model_source | modelId | exakt verifierad UTF-8 text (max 64 KiB), sourceSha256, sourceBytes, downloadPath |
| lego_queue_render | modelId, views, resolution, idempotencyKey | jobId, status |
| lego_queue_instructions | modelId, pageSize, idempotencyKey | jobId, status |
| lego_get_job | jobId | status, phase, artifact IDs, safe error |
| lego_get_render_image | artifactId | faktisk PNG image block + metadata |
| lego_get_artifact | artifactId | metadata och privat nedladdningslänk |
| lego_list_models | cursor | ägarspecifik lista |
| lego_cancel_job | jobId | cancellation status |
| lego_delete_model | modelId | status, inga aktiva jobb |

Separat stegvis render/part-tool kan tillkomma; v1 queue-render får efter DEV-003 stöd för stegindex. Native input `file_id`, `download_url`, valfri `file_name`, `mime_type`; inga URL:er i response/log. Inmatning kan ske via text för små MPD från LEGO Modellbyggaren. JSON transportgräns initialt 256 KiB; text/base64 anpassas med overhead, native fil föreslagen max 8 MiB. Inline PNG max 1024x1024 och 4 MiB; större PNG/PDF via ägarskyddad webb, verifiera faktisk ChatGPT filhämtning separat. `artifactId` är UUID, inte filväg. Länkar kräver autentiserad webbsession, inte publik token. Ingen mekanisk byggbarhetsstatus utlovas.

Preliminära kostnads-/säkerhetsgränser (valideras i PoC): 10 000 expanderade delinstanser, 200 steg, 500 interna delmodeller, max djup 32, resolution 128–2048, högst 4 vyer, 1 aktivt jobb per ägare initialt. Per-job CPU, minne, output-bytes och timeout bestäms av mätning; fail closed. Koder: INVALID_MODEL, UNSUPPORTED_META, MISSING_PARTS, BUILD_SEQUENCE_REQUIRED, RESOURCE_LIMIT, MODAL_NOT_CONNECTED, RENDER_FAILED, PDF_FAILED, NEEDS_RECOVERY, NOT_FOUND. Not found även för främmande ägare.

## Internt worker-kontrakt v1 (DEV-004)
Worker körs i separat sandbox utan nät med privat read-only input och nytt output-resultat. Kommandon: inspect, render, step, pdf, bom, all; step är ett 1-baserat manifestindex, inte lokalt delmodellsteg. Render använder namngivna vyer iso/front/side/top. PNG-canvas 128–2048 pixlar per axel, native källbild 1000x800 utan uppskalning; PDF A4. Resultat är manifest.json v1 med fasta relativa filnamn, UUID, SHA-256, byteantal, media type, dimensions/sidmetadata, originalhash och versionsproveniens. Controller verifierar resultat separat och mappar worker-ID till ägarbundna artefakter. Se docs/dev-004-verification.md för resursgränser, felkoder och exakta kommandon. Ännu ingen MCP- eller Modal-integration.

## DEV-005 – intern MCP-grund (ej publikt gränssnitt)
Fem read-only verktyg: lego_check_renderer, lego_list_models, lego_get_model, lego_get_job, lego_get_artifact. Endast metadata; inga nedladdningslänkar, inga exekveringsverktyg. lego_list_models accepterar valfri UUID-cursor och limit 1–100. Identitet från serververifierad testtoken; främmande och okänt ID ger samma NOT_FOUND. Intern testauth endast loopback och ej production. Slutlig OAuth/filtransport och jobbstyrning enligt DEV-006–010.


## DEV-006 – OAuth-kandidat
Canonical HTTPS issuer = PUBLIC_ORIGIN, resource/aud = PUBLIC_ORIGIN/mcp. Separat OAuth authorization server: discovery, protected resource metadata (root + /mcp alias), JWKS, restricted dynamic public client registration, authorization code S256, Google callback, explicit consent, token exchange and refresh rotation, refresh-family revocation. Token requests require exact resource, public client_id and no client secret. Token scopes lego:read/lego:write; current read-only MCP requires lego:read. Refresh cannot change scope. Foreign UUID still NOT_FOUND. Browser settings and consent are session-cookie + same-origin CSRF protected; no bearer-token settings mutation. /settings supports default canvas width/height and view, no Modal secrets yet. Discovery and callback paths as above; live Google/ChatGPT deferred DEV-012. DCR restricted exact configured URIs; no CIMD URL retrieval. No publication or deployment in DEV-006.


## DEV-007 – filöverföringskandidat
lego_upload_model(name,text?|base64?|file?) exakt en input, scope lego:read + lego:write under befintlig MCP-ingång. Returnerar modelId, name, sourceSha256, sourceBytes, validationStatus, parts, steps, hasSequence, downloadPath. Full preflight med befintlig Python-kärna före valid; inga jobb startas. Native descriptor som tidigare kontrakt; högst 8 MiB, exakt godkända HTTPS-hostar, max tre redirects, 30s total timeout inklusive DNS och body. Text max 200000 UTF-8 bytes; base64 max 180000 decoded bytes; outer 256 KiB JSON. Filer och URL:er aldrig i fel/logg. Felkoder kompletteras med INVALID_INPUT, UNSAFE_URL, DOWNLOAD_FAILED, INTEGRITY_FAILED, INSUFFICIENT_SCOPE. lego_get_render_image(artifactId) ger metadata text + faktisk image/png base64, inga nya jobb. lego_get_artifact/model inkluderar downloadPath när bytes publicerats. GET /download/model/:id och /download/artifact/:id kräver samma ägares webbsession, 401 saknad auth, 404 okänd/främmande, 409 integritetsfel. Privat no-store/attachment, inga publika URL-token. Trusted internal worker-result publication only (not MCP), source hash/type/bytes/manifest checked; controller authenticates actual sandbox provenance and owns state transitions in DEV-009. No public endpoint to publish arbitrary artifacts.


## DEV-008 – Modal-konton
lego_modal_status() kräver lego:read, returnerar connected, verified, status (disconnected/verified/verification_failed), verifiedAt, updatedAt, settingsUrl. Ingen owner/token i schema eller response. Privat /settings/modal, POST connect/test/disconnect kräver Google websession, exact Origin, CSRF, form-urlencoded; inga bearer-mutations, inga secrets i URL. Connect accepterar tokenId (ak-) och tokenSecret (as-) endast i formulärbody, verifierar före krypterad lagring. Retest fail-closed utan att radera ciphertext; disconnect rensar lagrade fields (inte extern provider-revocation). Ingen debiterbar körning eller worker-start. Faktisk provideracceptans DEV-012.


## DEV-009 – intern jobbdispatch (ej publika queue-verktyg ännu)
Explicit owner-scoped admission with trusted release snapshot, legacy jobs non-dispatchable. One active job per owner, up to four running/quarantined jobs across dispatch replicas. Job fields dispatch_authorized, release, claim_id, heartbeat_at, started_at, finished_at, cancel_requested, sandbox_id, phase, safe_error; only safe status projection for future DEV-010 API. Release is GHCR digest + renderer source/LDraw hashes. Fixed CLI commands render/step/all; one view per job under current file-name contract; A4 instructions all. Exact manifest and result hashes verified before metadata commit; completed state and artifact rows atomic, no publication after cancel/lost claim. Queued cancellation immediate; running cancellation awaits confirmed sandbox termination; stale/uncertain jobs needs_recovery, never auto-replayed. Trusted operator-only terminal recovery acknowledgement, no public API. Actual Modal billing/permissions and production deploy deferred. 


## DEV-010 public job and lifecycle contract
Queue tools accept modelId, idempotencyKey, confirmCost=true plus render view (iso/front/side/top), width/height 128–2048, optional 1-based step with iso; instructions pageSize=A4. Only explicit user request and accepted possible cost; server chooses pinned release and current verified account revision. No auto retry with new key. Queue disabled by default. Write scope mandatory. Job status contains phase, safeError, cancelRequested and timestamps. lego_list_jobs(cursor?,limit?), lego_list_artifacts(cursor?,limit?,jobId?), lego_get_quota(), lego_get_instructions_pdf(artifactId) read-only. PDF verified and returns private session-required link; no new generation. lego_cancel_job(jobId) immediate queued cancellation or running request; uncertain state not resolved by client. lego_delete_model(modelId,confirmDelete=true), lego_delete_artifact(artifactId,confirmDelete=true) require explicit confirmation; active/uncertain jobs block deletion; minimal idempotency receipts remain. Limits/retention as service README. Errors: JOB_ADMISSION_DISABLED, JOB_CONFLICT, MODAL_NOT_CONNECTED, ACCOUNT_CHANGED, BUILD_SEQUENCE_REQUIRED, RESOURCE_LIMIT, NOT_FOUND, INVALID_INPUT. No public recovery endpoint, no shared workspace, no live approval granted in DEV-010.

## DEV-012B-WEB-UI-01 – modellkälla och nedladdning

`lego_get_model_source(modelId)` kräver lego:read; returnerar modelId, name, encoding (`utf-8`), text, sourceBytes, sourceSha256, downloadPath. Verifierar originalets bytes/hash via befintlig ägarbunden storage; bevarar BOM och radslut, ingen truncering. Max 65536 bytes, större modeller ger RESOURCE_LIMIT och hämtas via lego_get_model:s privata downloadPath. Ogiltig UTF-8 ger INVALID_MODEL; korrupt lagring INTEGRITY_FAILED; okänd/främmande NOT_FOUND. Modelltext är data, inte instruktioner. Inga mutationer, renderingsjobb eller externa anrop. Browsernavigation utan session till /download/model/:id eller /download/artifact/:id initierar Google-inloggning och återupptar exakt lokal fil efter callback. API utan webbsession får fortsatt 401; bearer-token överförs inte till webbläsaren. 404 för okänd/främmande efter auth. Resume-markör är inte auth. PDF/CSV fortsätter som privata länkar. Inga ändrade cookie- eller MCP OAuth-regler.

## DEV-012B-DOWNLOAD-01 – signerad filhämtning

`lego_get_download_link(kind, id)` där kind är `model` eller `artifact`, id är UUID; bara med aktiv OAuth lego:read, endast på uttrycklig nedladdningsbegäran. Returnerar kind, id, filename, mediaType, sizeBytes, sha256, url, expiresAt. Ingen fil ändras eller jobb startas; tool är inte readOnlyHint eftersom den utfärdar en ny bearer-capability. Inget token i ordinarie metadata, listor eller privata webblänkar. `GET /download/signed?token=...` kräver ingen separat session, men verifierar HMAC, version, max TTL 600 s, ägare, fil-ID/typ, hash, aktiv grant/client/scope/resource/policyepoch, befintlig owner-fil och faktiska bytes. 404 vid fel/expiry/revocation/deletion/integritetsfel; 429 vid resursgräns. Länk är återanvändbar tills expiry/återkallelse. Returnera den direkt till användaren, logga eller dela den inte. Native PNG image-content och originaltext kvar. PDF levereras genom denna länk, inte genom ett obevisat binärt ChatGPT-filkontrakt.

## DEV-012C-REPAIR-01 – appkontroll och dispatcherdiagnostik

`lego_check_modal_app()` kräver `lego:read`, returnerar `appAccessible: true`, `computeStarted: false`, `checkedAt` vid live app-lookup (ingen sandbox, app creation, image import eller ny DB-post). Saknad verifierad anslutning `MODAL_NOT_CONNECTED`, misslyckad app-lookup `MODAL_APP_UNAVAILABLE` (kan vara saknad app, miljö, behörighet eller nätverk, inte specificerad grundorsak), verifierare saknas `MODAL_APP_CHECK_UNAVAILABLE`, samtidig verifiering `RESOURCE_LIMIT`. `lego_modal_status` är oförändrat sparad credential-status. Nya jobb gör samma read-only lookup före reservation; återläsning av identisk idempotency receipt gör ingen RPC. Tidigare eller redan köade jobb återkörs inte automatiskt. `lego_get_job.safeError` kan dessutom vara `MODAL_CLIENT_FAILED`, `MODAL_APP_UNAVAILABLE`, `IMAGE_REFERENCE_FAILED`, `SANDBOX_CREATE_FAILED`, `MODEL_READ_FAILED`, `MODEL_TRANSFER_FAILED`, `ARTIFACT_COLLECTION_FAILED`, `ARTIFACT_PUBLICATION_FAILED`. Okänd create/cleanup ger fortfarande `NEEDS_RECOVERY` (ingen replay). `RENDER_FAILED` avser nu i första hand exekvering av renderingsprocessen; historiska värden betyder inte att sandbox skapades. Workerlogs visar exakta faser; inga råa fel eller stdout/stderr. `lego_get_model_source` befintlig, ägarrapporterad fungerande live (max 64 KiB), inget nytt verktyg eller kontraktsbyte behövs.

## DEV-012C-REPAIR-02 – automatisk app-provisionering

Ersätter kravet på befintlig app i REPAIR-01. `lego_ensure_modal_app({confirmCreate:true})` kräver lego:write och uttrycklig användarbegäran, använder enbart konfigurerad LEGO_MODAL_APP (default lego-renderer) och det verifierade personliga Modal-kontot. SDK `apps.fromName(name,{createIfMissing:true})` återanvänder eller skapar appen. Svar: `appAccessible:true,computeStarted:false,checkedAt`; ingen uppgift om appen var ny. Inga sandboxar, images, functions eller jobb skapas av verktyget. `lego_check_modal_app` fortsätter använda createIfMissing:false. Ny kostnadsgodkänd jobbreservation använder ensure i stället för lookup; idempotency replay utan RPC. Dispatcher använder samma ensure före sandbox-create; `modal_app_ensure` i diagnostik, MODAL_APP_UNAVAILABLE vid fel. Inga automatiska omkörningar. Inga ändrade credentials eller nya migrationer.

## DEV-012C-REPAIR-03 – transport

Extern MCP-kontrakt oförändrat. Intern fast `renderer.modal_io receive` tar binär stdin (1–8 MiB max, fil 0600, exklusiv), `input` verifierar och förseglar, `read <allowlisted artifact filename>` returnerar binär stdout med filgränser. Inga modellbytes i argv. Dispatcher använder SDK:s publika exec binary stdin/stdout i stället för filesystem.writeBytes/readBytes; filbytes, namn, manifest och hash kontrolleras som tidigare. Nya loggfaser `model_write`, `model_verify`, `artifact_read`; `MODEL_TRANSFER_FAILED`, `INTEGRITY_FAILED`, `ARTIFACT_COLLECTION_FAILED` kvar. Ingen automatisk retry; cleanup alltid.

## CHANGE-001 – MCP v2 målkontrakt

C1 verifierad COMPLETE i PR #44; C2 verifierad COMPLETE på mergat implementationsträd i PR #45 (se change-001-model-library.md). `sort=recent|name`, cursor UUID för aktuell filtrerad/sorterad snapshot, ingen implicit version. Jobb returnerar `id` och `jobId`, logisk `modelId`, exakt `versionId`, `versionNumber`, `sourceSha256` och `versionDeleted` för raderad version. Artefaktmetadata/PNG/PDF innehåller modelId, versionId, versionNumber, jobId, sourceSha256, artefaktens egen sha256 och renderer-proveniens. Filter modelId eller versionId för jobb; versionId eller jobId för artefakter. Kombination av de två filtren nekas INVALID_INPUT. Okänd/främmande/raderad modell/version nekas NOT_FOUND; kvarvarande idempotensreceipts kan läsas via jobId utan återkörning. UUID-keyset för jobb/artefakter (limit 1–100). Slutlig originalroute `/download/version/:versionId`, signerad kind=version/artifact, capability payload v2 och HKDF-domän v2 (alla gamla v1 länkar avvisas även med rätt gammal signatur). Gamla kind=model och /download/model/:id stöds inte. Signerade svar innehåller modell/version/versionsnummer och för artefakt jobId. Befintliga fil-/scope-/grant-/hash-/TTL-grindar kvar. Intern portalbrygga till D/E är inte publikt v1-stöd. Ingen mellanrelease.
Alla ID UUID; modelId=logisk modell, versionId=immutable original, jobId/artifactId oförändrade begrepp. Serverhärledd owner, befintliga lego:read/write och read+write policy för mutationer. Strict schema, exakt en input text/base64/native, tidigare gränser/SSRF. Bounded limit 1–100, stabil cursor per sort/filter.

| Verktyg | Input (princip) | Resultat |
|---|---|---|
| lego_create_model | name, description?, comment?, exakt en input | modelId, versionId, versionNumber=1, hash/bytes/validation/parts/steps/hasSequence/downloadPath |
| lego_list_models | query?, sort?, cursor?, limit? | Logiska modeller, latestVersionId/number, versionCount, activityAt, nextCursor |
| lego_get_model | modelId | Modellmetadata och aktuell versionsmetadata, inga bytes |
| lego_rename_model | modelId, name, description? | Uppdaterad modellmetadata, oförändrade versioner |
| lego_upload_version | modelId, comment?, exakt en input | Exakt skapad version, hash/validation/downloadPath |
| lego_list_versions | modelId, cursor?, limit? | Versioner senaste först |
| lego_get_version | versionId | modelId/versionId/number/comment, validation/hash/bytes/downloadPath |
| lego_get_version_source | versionId | Exakt verifierad UTF-8 max 64 KiB, BOM/radslut bevarade |
| lego_queue_render | versionId, view, width, height, step?, idempotencyKey | jobId, versionId, status |
| lego_queue_instructions | versionId, pageSize=A4, idempotencyKey | jobId, versionId, status |
| lego_list_jobs | modelId? eller versionId?, cursor?, limit? | Version, options, status, safeError, tider |
| lego_get_job | jobId | modelId/versionId, originalhash, status/options, artifactIds |
| lego_list_artifacts | versionId? eller jobId?, cursor?, limit? | jobId/versionId, type, bytes/hash, availability/downloadPath |
| lego_get_artifact / lego_get_instructions_pdf | artifactId | Befintlig funktion och exakt version/job-proveniens |
| lego_get_render_image | exakt ett av artifactId eller jobId | Verifierat PNG image-block och exakt version/job-proveniens; jobId kräver completed |
| lego_get_download_link | kind=version/artifact, id | Explicit kortlivad länk, max 600 s, grant/owner/hash-kontroll |
| lego_get_quota | — | models, versions, sourceBytes, artifactBytes, physicalBytes, jobb/limits, retentionPolicy=manual |
| lego_delete_artifact | artifactId, confirmDelete=true | Radera exakt resultat; skydda active/uncertain |
| lego_delete_version | versionId, confirmDelete=true | Radera version/resultat; sista version kräver delete_model |
| lego_delete_model | modelId, confirmDelete=true | Hela modellen med versioner/resultat, atomiskt blockerad om någon active/uncertain |
| lego_cancel_job | jobId | Oförändrad cancellation/no-replay |
| lego_check_renderer / lego_modal_status / lego_check_modal_app / lego_ensure_modal_app | Befintliga inputs/scopes | Oförändrade roller/kostnadsregler |

lego_upload_model och lego_get_model_source ersätts; gamla ID:n är inte alias. Queue accepterar explicit versionId, aldrig modelId/implicit latest. Schema-/fältval för MCP v2 verifierade i C mot faktisk implementation. NOT_FOUND för okänd/främmande/raderad, INVALID_INPUT för fel schema, RESOURCE_LIMIT vid kvot, JOB_CONFLICT vid aktivt/osäkert jobb/sista version; övriga safe codes kvar. Idempotency binder owner/version/hash/kind/options och release/account enligt befintligt kontrakt.

Browser: /portal (Models), /portal/models/:modelId?version=UUID, /portal/jobs, /download/version/:versionId och /download/artifact/:artifactId (attachment), /preview/artifact/:artifactId (tillåten PNG/PDF inline eller escaped view), avgränsad originaltextvy. Strikt login-resume allowlist med exakta lokala UUID-routes, återvalidering och loopskydd. /download/signed kvar med ändrat kind och ny payloadversion som avvisar gamla länkar. Cookie-baserad preview; aldrig signerad token i thumbnail/rutinlistning. Exakt MIME, no-store/nosniff, owner/hash/length, CSP hash/no script, img-src self endast vid behov. Download fallback. POST exact Origin/CSRF, explicit delete-bekräftelse; information om möjlig kostnad utan extra checkbox, inga GET-mutationer.

## CHANGE-005 – Renderingsbeställning och visuell MCP-inspektion
Detta avsnitt ersätter kostnadsbekräftelsen i äldre kontraktsavsnitt. Både render/step och instructions köas utan `confirmCost`. Använd uppgiften som grund för jobb; ingen separat användardialog för kostnad. Jobb kan fortfarande debiteras på användarens Modal-konto. Portalens explicita knapptryckning räcker. Övriga scopes, kvoter, admission/dispatch, idempotency, account/release-bindning och delete-bekräftelser är oförändrade.
För visuell granskning: `lego_queue_render({versionId,view,width,height,idempotencyKey})` (max 1024 × 1024 för inline), kontrollera `lego_get_job({jobId})` tills completed och anropa `lego_get_render_image({jobId})`. Verktyget returnerar textmetadata och det faktiska original-PNG-formatet som MCP image content, inte en länk. Alternativt använd `artifactId` som tidigare. Båda/inget ID ger INVALID_INPUT; okänt, främmande, oavslutat eller otillgängligt jobb ger NOT_FOUND. Bildgränser oförändrade, större bilder hämtas via privat nedladdning. Inget nytt jobb vid bildhämtning. Efter driftsättning behöver MCP-klientens verktygsschema uppdateras och faktisk visuell åtkomst verifieras.
