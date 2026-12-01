# MCP-kontrakt (föreslaget, v1)
Scope-namn: `lego:read`, `lego:write`. Separat OAuth-resurs `/mcp`. Använd serverhärledd ägare, aldrig owner i arguments. Jobbverktyg märks muterande; fetch/status read-only.

| Verktyg | In | Ut |
|---|---|---|
| lego_check_renderer | — | backend/version/capabilities, ingen Modal-start |
| lego_modal_status | — | connected/verified/settingsUrl, inga nycklar |
| lego_upload_model | name, exakt en av text, native file, base64 | modelId, SHA-256, parts/steps, validation |
| lego_get_model | modelId | metadata, diagnostik, downloadPath |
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
