# DEV-012C-REPAIR-01 – första livefel och verifiering

## Evidens och avgränsning
Ägaren rapporterade att första livejobbet med 2-klossmodell, 512x512 iso, gick från queued till running till failed/terminal RENDER_FAILED efter 644 ms, utan artefakter. Worker-logg tom. 1 jobb senaste 24h, 0 aktiva. Modellkälla lästes tillbaka via befintligt lego_get_model_source. Inget bevis på att appen saknas, image-pull lyckades eller sandbox skapades; kostnad okänd. Ingen ny betald körning här.

Tidigare kod controller.ts: await apps.fromName(appName,{createIfMissing:false}) före sandbox-create; images.fromRegistry bygger referens, inte verifierad import. Exceptions klassificeras generiskt; stdout/stderr ignoreras (utom begränsad strukturerad stdout), cleanup kan överskugga ursprungligt fel. Dispatcher loggar inte jobb. Credential verifier listade miljöer, inte app.

## Jämförelse
- [Agent Workspace sandbox provider](https://github.com/erland/agent-workspace/blob/c973c46c9bea62fdb953233b8c8230d789d352fc/src/providers/modal/modal-sandbox-provider.ts) använder createIfMissing:true; dess credential-verifier skapar en liten sandbox (kan debitera); [operation-timing](https://github.com/erland/agent-workspace/blob/c973c46c9bea62fdb953233b8c8230d789d352fc/src/diagnostics/operation-timing.ts) loggar fasta operationer/tider utan råfel.
- [Blender Workspace runner](https://github.com/erland/blender-workspace/blob/35266454940841395a0ae8400d278b3bc666fb83/modal_provider/runner.py) använder App.lookup(...,create_if_missing=True); [diagnostik](https://github.com/erland/blender-workspace/blob/35266454940841395a0ae8400d278b3bc666fb83/docs/modal-job-diagnostics.md) använder en ändlig fas-/kodvokabulär; token-verifier gör read-only getImageBuilderVersion.
- [Modal JavaScript SDK](https://modal.com/docs/sdk/js/latest/intro) dokumenterar app-lookup och sandbox-create som separata operationer. Ingen extern kod kopierad.
- LEGO behåller befintlig app som explicit förutsättning, separat read-only lookup, inga nya resurser. Samma name/default environment i API och worker. App lookup failure bevisar inte saknad app. Om ägaren behöver provisionera appen kan det göras uttryckligen i rätt workspace (Modal Python SDK App.lookup(name,create_if_missing=True)); ingen automatisk skapning i denna release.

## Verifieringsplan
1. Unit-test app lookup false, inga compute-operationer, validerat namn. Isolerad verifierare behåller 10s RPC/15s subprocessgräns, ingen logg av raw SDK error.
2. Real PostgreSQL lifecycle test: app-check-failure konsumerar ingen kvot, idempotent replay kräver ingen ny app-RPC, konflikter bevaras, revision-kontroll. HTTP MCP: lyckad/nekad/ej ansluten app, inga secrets/nya jobb.
3. Real PostgreSQL dispatcher test: tidiga app-/image-fel ger fasta specifika felkoder och ingen sandbox, loggar med stage och jobId utan raw provider error; behåll timeout/cancel/account change/uncertain-create/cleanup no replay. Migration 008 via ordinarie migration tests, gamla värden och roller oförändrade.
4. Befintliga fem CI-workflows (TypeScript, PostgreSQL, WebKit, LDView, PDF, worker/Compose/scans). Ingen skarp release eller betald Modal-körning.
5. Separat live efter release: admission=0 och dispatch=0, lego_check_modal_app, kontroll av konfigurering och credentials. Om app lookup fungerar bevisar det inte image import. När ägaren uttryckligen godkänner ett nytt jobb: en 512x512 iso, kontrollera stage logs, faktisk PNG/hash, sandbox cleanup och billing. Vid NEEDS_RECOVERY först verifiera att tidigare sandbox verkligen stoppats. Ingen auto-retry.

CI pending for this implementation; not a root-cause fix proven in live deployment.

## Uppföljning (DEV-012C-REPAIR-02)

PR #14 har fem godkända CI-körningar på 6ce6624f3a70bed68ee852718f5bacec5fa670d8, merge 1b521980f066b5202a7fe50e45fdd35ac6084985. Ägaren rapporterar nu att appkontrollen klagar på saknad app. Därför ersätts det tidigare manuella appkravet av explicit get-or-create före ny godkänd jobbreservation och vid dispatch samt ett separat provisioneringsverktyg utan compute. Se ADR-016. Tidigare första livefelets exakta grundorsak fortfarande inte oberoende bevisad. Testerna i denna PR använder simulerad provider, inte ägarens Modal-konto.
