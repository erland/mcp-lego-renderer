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

## Completion – 2026-12-07
PR [#23](https://github.com/erland/mcp-lego-renderer/pull/23) already merged, as is IMP-001A completion PR #22. All five PR workflows completed/success: [47756126229](https://github.com/erland/mcp-lego-renderer/actions/runs/47756126229), [47756126096](https://github.com/erland/mcp-lego-renderer/actions/runs/47756126096), [47756126166](https://github.com/erland/mcp-lego-renderer/actions/runs/47756126166), [47756126467](https://github.com/erland/mcp-lego-renderer/actions/runs/47756126467), [47756126011](https://github.com/erland/mcp-lego-renderer/actions/runs/47756126011). Verified head 38ff28312040d123a2704242af6a46541578d0fb, actual CI checkout 28a010b74becf58379153f8f360eb1243c92c2b3, tree f0c4cdcd8af64e5f80ddc3af1508a88e4ec09c9b. Compared every blob and mode with merged main bb9d2397d647f8cd15d16b6947db8275e3957fff; differences limited to .system-builder/work-status.yaml, docs/imp-001-image-optimization.md, docs/imp-001a-baseline.md (IMP-001A documentation/state). No verification-relevant drift.

Actual service job 146419791152: 65/65 tests PASS, zero failures, including strict quota parser, persistent rolling quota and configured low limit/shared render/instructions/owner isolation; WebKit 1/1 PASS. Worker job 146419789644: real MCP/portal/offline Docker E2E PASS, Compose/production build, scan, notices/source gate and baseline measurements PASS. No code repair required.

Main push snapshot: successful runs 47756636455, 47756636417, 47756636525, 47756636516; pending runs 47756636540. Technical COMPLETE rests on full PR CI and identical implementation tree, not on uncompleted main runs. Completion-only PR changes status and this evidence note. Actual deployment and quota override still require owner release/recreation and read-only lego_get_quota verification. No merge, release, deploy or Modal execution performed here. DEV-012B/C live acceptance remains a separate gate; live evidence reconciliation is outside this completion-only scope.
