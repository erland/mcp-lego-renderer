# IMP-001B – Lättviktig dispatcher

Utgår från 893cfae6b657bd12ce463ca236045d290dbea623. IMPROVE, avgränsat till dispatcher-paketering. Ägaren skjuter upp kvarstående liveacceptans till IMP-001F, inte avskrivning. API och renderer har oförändrade Docker-steg; servicekod, migrationsfiler, Compose, Node-/Python-lockar, worker-kontrakt, säkerhets- och releasegrindar oförändrade. Revisionmetadata kommer naturligt att ändras.

## Implementation
Direkt digestlåst Ubuntu-bas och samma signerade APT-snapshot som befintlig renderer. Behåll CA-bootstrap från befintlig verifierad CI/releaseprocess, installera ca-certificates, libatomic1, libstdc++6, python3 och python3-venv utan recommends. Samma Node-binary, UID/GID 10001, /private 0700, migrationskod, /opt/modal och låst Modal SDK 1.4.1. Inga Qt, Mesa, LLVM, Xvfb, LDView, LDraw eller PDF-bibliotek. Inga nya tjänster eller credentials.

## Verifiering
Bygg actual production images, kontrollera paketfrånvaro, SDK/TLS och controller EOF utan nät/credentials/compute, kör befintlig verklig PostgreSQL/Compose-migration och återhämtning, offline MCP/renderer E2E samt full regression. Mät med samma instrumentering som A (706176114 bytes dispatcher); rapportera faktiska bytes, lager och paketdifferens. Mätning sker före source-gate för att få evidens även när den ännu inte är godkänd; gate oförändrad och måste PASS. 

## Käll- och licensgrind
Den nya exakta inventory-hashen är inte känd före första riktiga build. Behåll tidigare source-access-baseline.json och public-source.py oförändrade initialt, vilket avsiktligt blockerar publiceringsgodkännande tills faktisk kandidat-inventering granskats. Jämför varje ny OS-paket/source/version mot tidigare verifierad distribution, kontrollera nya/ändrade källversioner och notices och behåll Python-/Node-inventory/notice-verifiering. Uppdatera fingerprints först efter konkret granskning av faktiskt CI-evidence; kör därefter full CI igen. Ingen automatisk acceptans av hashvärden eller undantag från HIGH/CRITICAL-grinden. PENDING_CI_AND_SOURCE_REVIEW tills detta är gjort.
