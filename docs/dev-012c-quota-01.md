# DEV-012C-QUOTA-01 – Konfigurerbar renderingskvot

## Beslut och avgränsning
CHANGE: ägaren begär en operatörsstyrd konfiguration, inte en ändring av default eller klientkontrakt. Tidigare både Lifecycle.MAX_DAILY_JOBS och repositories.reserveJob krävde exakt 10. Inför delad strikt validering i jobs/limits.ts, en gång vid produktions-API-start, injicera effektivt värde i Lifecycle. Samma instans används för reservation och lego_get_quota. Repository validerar även numeriskt policyintervall som försvar på gränsen; owner-lock, idempotency, SQL count, account revision, unique active job, RLS och lagringskontroller oförändrade. Compose injicerar bara i mcp; dispatcher/migration använder inte kvoten. Default 10 även för tomt värde och direkt konstruktion i tester. Ingen klientparameter, migration, dependency eller ändring av bygg-/releasegrindar. Lägre kvot avbryter inte befintliga jobb och räknaren nollställs inte. Högre kvot är inte kostnadstak. 

## Verifiering
- Strict parser: default/tom, 1, 50, 1000, negativa, noll, >1000, bråk, exponent, whitespace och felaktig text. Lifecycle och repo försvar.
- Verklig PostgreSQL: befintlig 10-gräns, 50 tillåter reservation nr 11, 2 blockerar nr 3 för både render/instructions, per-owner isolering, aktiv-jobbgräns, idempotent retry efter kvot, cancellation/deletion och 24h-rullning. Mockad Modal app, ingen compute.
- Befintlig real MCP/HTTP + offline Docker E2E med konfigurerad kvot 4: två renderingsresultat, en cancellation, ett account-change failure räknas; femte jobb nekas, kvotrapport matchar, receipt oförändrad. Inga extra sandboxjobb.
- Compose normalisering testar default och 1/50/1000/tomt, bara API får värdet.
- Alla befintliga CI-gates krävs före COMPLETE. Inga produktionsdata, release, driftsättning eller betald Modal-körning.

## Projektstatus
Utgår från mergad PR #21; separat completion PR #22 är ännu öppen vid start. Registrera detta av ägaren uttryckligen beställda steg utan att ändra IMP-001A:s pågående completion-transition eller liveacceptansstatus. PENDING_CI tills verifiering. Vid completion samordnas nästa steg med faktiskt mergad status, innan IMP-001B. 
