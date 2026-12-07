# IMP-001 – Lättviktiga images utan kontraktsändring

## Baseline och avgränsning
Källa: 52f800cb13643772492f31e49e542f29b2dfb607. API ärver lego-worker:dev004; dispatcher ärver lego-worker-deps:dev004 med Qt/Mesa/Xvfb/ReportLab/Poppler även om den bara styr Modal. Renderern kopierar LDView-deb och complete.zip till egna lager före installation/uppackning och radering; underliggande arkivlager kvarstår. Blender Workspace använder separata node:22-bookworm-slim API/worker och separat Debian/Blender-image (referenscommit 35266454940841395a0ae8400d278b3bc666fb83). Ingen kodöverföring. API-preflight använder Python-standardbibliotek och officiellt LDraw-delinnehåll/index, inte LDView.

Mål: mindre lokal disk- och pullbelastning, mindre onödig dependency-yta. Bevara FR-001–018, NFR-001–007, originalbytes, full preflight, renderer-kontrakt, säkra jobs, privat åtkomst, befintliga tre GHCR-images, en LEGO_VERSION, digest/provenance, signed snapshots/locks, aktuella notices och motsvarande källåtkomst. Ingen ny tjänst eller DB-migration.

## Steg och done
| Steg | Leverans och beroenden | Verifiering / done |
|---|---|---|
| A | Statusreconciliation, plan, baselineinstrumentering; REPAIR-07 teknisk PASS | Samtliga befintliga CI-gates PASS; faktiskt image-size-report.json för oförändrade tre images; revisions-/image-ID-bundet, numeriska storlekar, paket och delade diff-ID:n. Ingen imageändring. |
| B | Lättviktig dispatcher; A | Ingen Qt/GL/Xvfb/LDView/LDraw/PDF-deps i dispatcher; Python SDK/Node, migrationsgate, actual DB recovery, no-replay, offline transport och security PASS; uppdaterad granskad källbaslinje; mät före/efter. |
| C | Lättviktigt API med fullt låst LDraw; B | Identisk preflight på positiva/negativa fixtures, samma limits, hash och isolering; inga renderer-/grafik-/PDF-bibliotek; HTTP/MCP/auth/Compose/security/source PASS; mät. |
| D | Kompakt LDraw-index; C | Generera deterministiskt från exakt låst bibliotek, jämför hela giltiga del-/primitiv-/färgmängden och preflight-utfall, avvisa korrupt eller felversionerad indexdata; behåll licens/provenance, rollback; mät. |
| E | Ta bort onödiga COPY-arkivlager; D | Behåll installerade bytes, pinning och renderer CLI; regression PNG/PDF/CSV/JSON, resursisolering och manifests; mät. |
| F | Samlad jämförelse och readiness; E | Full CI PASS, exakt image- och lagerjämförelse, uppdaterad source/access review, scans och releasegate; slutförd kvarstående DEV-012B/C liveacceptans och regression på optimerad version före produktionsgodkännande (separat ägarbeslut för deployment/compute). Ingen automatisk release. |

Ägarbeslut 2026-12-07: AT-01–04 har PASS inom respektive scope. Kvarstående liveacceptans skjuts upp till IMP-001F. B–E får implementeras efter föregående tekniskt PASS, men inga produktionsgodkännanden innan kvarstående DEV-012B/C och regression på optimerad version har verifierats. CI-, licens-, säkerhets- och publiceringsgrindar kvar. Vid fel, REPAIR före nästa steg. Om en optimering inte ger mätbar relevant nytta, ompröva steget i stället för att införa komplexitet. Ingen godtycklig procentuell spargaranti före baseline.

## Mätmetod
I DEV-004 efter scan och insamlad distributionsevidens, före oförändrad source-gate (mätning även vid ej godkänd källbaslinje) körs deploy/measure-image-sizes.py på de redan byggda tre linux/amd64-images. Ingen pull, ny build, registry-publicering, DB eller Modal. Isolerade read-only engångscontainrar med fasta dpkg-query/du-kommandon, samma nonroot UID, nät av. Docker Engine GET history på lokal Unix-socket för exakta numeriska history-storlekar; image inspect ger image-ID, Size och rootfs diff-ID:n. Rapporten innehåller:
- imageInspectBytes (Docker Engine-värde; inte komprimerad GHCR-pullstorlek eller exklusiv fysisk disk);
- historyEntries (exakta bytes per history-rad, noll för metadata när Engine rapporterar det; ingen förmodad ett-till-ett mapping till diff-ID);
- rootfsLayerOwnership (gemensamma/egna diff-ID:n, inte en uppskattad fysisk bytesumma);
- dpkg Installed-Size i KiB per paket (paketmetadata, inte verklig diskförbrukning), summa samt antal saknade värden;
- du -sb för valda fasta kataloger (apparent bytes; summeras inte till fysisk disk), samt exakta indataarkivstorlekar och SHA-256;
- git-revision, Docker Server/API-version, platform, lokala image-ID:n.

JSON och sammanfattning arkiveras i worker/output/deployment/image-size-report.json respektive image-size-summary.txt i befintlig CI-evidence. Första faktiska baseline binds till lyckad CI-revision när A slutförs. CI:s PR-merge-revision kan skilja sig från branch-head; rapporten anger faktiskt byggd Git-revision och image-ID. Jämför samma mätmetod/arkitektur vid varje steg, redovisa även gemensamma lager. Komprimerade registry-bytes och fysisk Coolify-disk är separata mått; mät vid behov med docker system df -v på host. Ingen absolut bytesvinst påstås före faktisk CI.

## Källåtkomst och säkerhet
A ändrar inga Dockerfiler, build-scripts, paketlåsfiler, source-access-baseline eller releasekontroller. B–E måste granska ändrade paket, exakta versioner, notices och källåtkomst innan baseline ändras; aldrig bara godkänna nya hashvärden för att få CI grönt.


## Verifierad baseline
IMP-001A tekniskt COMPLETE efter PR #21 och main CI PASS. Faktiska bytevärden, revisionsbindning, analys och begränsningar finns i [imp-001a-baseline.md](imp-001a-baseline.md). Inga runtimeändringar. IMP-001B är godkänt att påbörjas enligt ägarens uppskovsbeslut ovan.

## IMP-001B verified
Technical COMPLETE: [dispatcher verification](imp-001b-dispatcher.md), 357846579 bytes vs 706176114 bytes (49.33% reduction), repeat CI and strict source/security gates PASS. After merge, IMP-001C is next. Remaining live acceptance still required at IMP-001F.

## IMP-001C verified
Technical COMPLETE: [API verification](imp-001c-api.md), 839686718 bytes vs 1329565409 bytes (36.85% reduction). Full library and 21/21 fixture equivalence, strict source/security gates PASS. Repeat measurement confirms reduction; minor build-size variance within bounded 1 MiB guard for unchanged images, no image byte-reproducibility claim. After merge, IMP-001D is next. Remaining live acceptance required at IMP-001F.

## IMP-001D verified
Technical COMPLETE: [index verification](imp-001d-index.md), API 291804534 bytes vs 839686718 bytes (65.25% reduction). Deterministic 396960-byte index, exact full part/primitive/color equivalence, 21/21 fixture and 17/17 corruption tests, strict source/security gates PASS. Repeat measurement identical. Dispatcher and renderer unchanged. After merge, IMP-001E is next. Remaining live acceptance required at IMP-001F.

## IMP-001E verified
Technical COMPLETE: [renderer verification](imp-001e-renderer.md), final renderer 1021810527 bytes vs IMP-001D 1159847830 bytes (11.90% reduction), repeat same-build archive saving exactly 138067314 bytes and 9 to 7 layers. Installed content, PNG/PDF raster and text, CSV/JSON, manifests and negative regressions, WebKit and strict source/security gates PASS. API/dispatcher functions unchanged. All measured optimizations B–E technically verified; after merge IMP-001F remains, including final comparative analysis and deferred live acceptance. No production readiness until remaining gates and separate owner decisions.

## IMP-001F – avgränsad teknisk slutverifiering
F1: [tekniskt releaseunderlag](imp-001f-technical-review.md); F2: [driftsättnings- och acceptansplan](imp-001f-live-plan.md). F1 teknisk CI och dokumentation, F2 ägarauktoriserad release/deployment/liveacceptans. Detta är två moment inom samma steg, inte nya systemfunktioner. IMP-001F/DEV-012B/C/012 får inte markeras COMPLETE innan obligatorisk liveacceptans PASS. Ingen release eller compute i F1.

F1 tekniskt PASS: [verifierat releaseunderlag](imp-001f-technical-review.md), samtliga fem PR #29 CI-flöden inklusive strikt källkodsgrind godkända. F2 återstår; IMP-001F och DEV-012 kvar IN_PROGRESS, produktionsgodkännande blockerat. Inga ändrade releasekrav.
