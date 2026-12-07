# IMP-001B – Lättviktig dispatcher

Utgår från 893cfae6b657bd12ce463ca236045d290dbea623. IMPROVE, avgränsat till dispatcher-paketering. Ägaren skjuter upp kvarstående liveacceptans till IMP-001F, inte avskrivning. API och renderer har oförändrade Docker-steg; servicekod, migrationsfiler, Compose, Node-/Python-lockar, worker-kontrakt, säkerhets- och releasegrindar oförändrade. Revisionmetadata kommer naturligt att ändras.

## Implementation
Direkt digestlåst Ubuntu-bas och samma signerade APT-snapshot som befintlig renderer. Behåll CA-bootstrap från befintlig verifierad CI/releaseprocess, installera ca-certificates, libatomic1, libstdc++6, python3 och python3-venv utan recommends. Samma Node-binary, UID/GID 10001, /private 0700, migrationskod, /opt/modal och låst Modal SDK 1.4.1. Inga Qt, Mesa, LLVM, Xvfb, LDView, LDraw eller PDF-bibliotek. Inga nya tjänster eller credentials.

## Verifiering
Bygg actual production images, kontrollera paketfrånvaro, SDK/TLS och controller EOF utan nät/credentials/compute, kör befintlig verklig PostgreSQL/Compose-migration och återhämtning, offline MCP/renderer E2E samt full regression. Mät med samma instrumentering som A (706176114 bytes dispatcher); rapportera faktiska bytes, lager och paketdifferens. Mätning sker före source-gate för att få evidens även när den ännu inte är godkänd; gate oförändrad och måste PASS. 

## Käll- och licensgrind
Den nya exakta inventory-hashen är inte känd före första riktiga build. Behåll tidigare source-access-baseline.json och public-source.py oförändrade initialt, vilket avsiktligt blockerar publiceringsgodkännande tills faktisk kandidat-inventering granskats. Jämför varje ny OS-paket/source/version mot tidigare verifierad distribution, kontrollera nya/ändrade källversioner och notices och behåll Python-/Node-inventory/notice-verifiering. Uppdatera fingerprints först efter konkret granskning av faktiskt CI-evidence; kör därefter full CI igen. Ingen automatisk acceptans av hashvärden eller undantag från HIGH/CRITICAL-grinden. PENDING_CI_AND_SOURCE_REVIEW tills detta är gjort.

## Candidate results – first CI revision
[DEV-004 run 47758245187](https://github.com/erland/mcp-lego-renderer/actions/runs/47758245187), artifact 16032484086, checkout 33f19c5b469d03b69f9814d4cff87e20fec220b3. Actual build, isolated renderer/transfer, MCP/Compose migration/recovery, nonroot SDK/TLS and offline controller smoke, scan, notices collection and size comparison passed. Source-access gate alone failed as intended on changed exact fingerprint. Previous and candidate evidence archives compared in full; source review in deploy/source-access-review.md. 

| Image | IMP-001A bytes | Candidate bytes | OS package count |
|---|---:|---:|---:|
| API | 1329564197 | 1329565409 | 266 |
| Dispatcher | 706176114 | 357846579 | 113 |
| Renderer | 1159877841 | 1159877841 | 266 |

Dispatcher saves 348329535 bytes (49.33%); installed OS KiB 462206 -> 126892; RootFS 15 -> 15 layers, distinct across all three 27 -> 29, shared 9 -> 9. API difference 1212 bytes versus historic baseline after intermediate code changes; build/API stages byte-identical to current main, unchanged OS inventory. Renderer exact size unchanged. Layer sharing changes mean sum-of-image savings are not unique physical Coolify-disk savings. Candidate Trivy MEDIUM/LOW dispatcher 157/8, HIGH/CRITICAL 0; npm audit 0. No new packages, versions or license notices; all retained dispatcher notice bytes identical. Full source union 180 unchanged. Source baseline now updated only for reviewed actual inventory and build-file fingerprints; second CI must PASS before COMPLETE. 
