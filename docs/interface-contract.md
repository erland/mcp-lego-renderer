# MCP-kontrakt (föreslaget, v1)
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
