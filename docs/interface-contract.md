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
