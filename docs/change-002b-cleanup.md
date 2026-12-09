# CHANGE-002B-CLEANUP – Avveckla tillfällig visuell testproduktion

Ägarbeslut efter merge PR #54 (62b5e528ed67cd2cd08da843021935bfecde33e5): avlägsna tillfälliga bilder/experiment som användes för manuell ChatGPT-analys, före CHANGE-002C. Ingen ändring av produktionskod, stil, säkerhetsgrindar, resursgränser, workflows eller release/deploy/Modal.

- Historisk REV1 (8 fall × 7 exporter) tas bort ur aktiv kod och CI; tidigare evidens kvar i Git-historik/rapporter. Ersätt med liten faktisk produktionstest för svart, transparent ALPHA 128 och METAL: 6 renderingar, verifiera betrodd VALUE/materialsuffix och nya exakta magentapixlar enbart på höger (ny) del i separerat par. Inte en garanti för full färg-/materialpixelidentitet med ändrad kantbredd. Enhetstester för exakta färgdefinitioner, multiset och fallback kvar.
- REV2:s fyra alternativa stilvarianter och separat referens (5 renderanrop) tas bort. Produktionsmagenta/EdgeThickness=2 verifieras i små och stora fixture. Behåll 14-sidig och 50-sidig verklig PDF, samtliga nuvarande semantiska kontroller (inkl. Borgs 47 inbäddade pixeljämförelser), värmecache/determinism, budget/atomicity, worker CLI, originalhash, säkerhet och Compose. Ingen försvagning av produktionsgrind.
- Ta bort 94 fullsidors PNG-preview (14+50+7+8+7+8) och fem borg-översikter; PDF-sidantal kontrolleras direkt via Poppler (även repeated), PDF-text och bildplaceringar/CLI:s check_pdf kvar. Ingen visuell acceptans av nya layoutändringar påstås; framtida sådan görs från faktisk PDF.
- Dubblett warm.pdf tas bort först efter bytejämförelse, liten fixtures dubblett av cached cover tas bort; verkliga core/CLI-PNG och faktiska PDFs kvar. Efter samtliga produktionskontroller raderas endast PNG i fyra explicita test-rendercache-kataloger; misslyckade körningar före cleanup behåller diagnostik. JSON med renderhashar, loggar, faktiska artefakter och service-evidence kvar. Ingen ändring i artifact-workflow eller release-publicering; samma test-production.sh används av PR och release.
- Baslinje: full CI 48395144409, production artifact 16330544385, 20 769 110 komprimerade byte. Historiska små/borg-PDF SHA-256 och markeringsresultat jämförs mot ny CI. PRODUCTION_VERIFICATION_SECONDS loggas i ny körning, jämför med tidigare teststegs loggtider där tillgängligt; enstaka observationer, ingen hård tids-/storleksgrind. Förväntad minskning, ej uppmätt innan CI.

Status IMPLEMENTED_PENDING_CI. CHANGE-002B fortsatt COMPLETE, CLEANUP och C separat. Full CI krävs före CLEANUP COMPLETE och nästa C. Ingen release, deploy eller Modal.

## Slutverifiering – COMPLETE 2026-12-09

Verifierad implementation `52433bc1baeec723a87c9d7b38b3a15de5dd4d67`. [CI 48401685908](https://github.com/erland/mcp-lego-renderer/actions/runs/48401685908) success, production 148652826576 och service 148652827091 success. Jämför närmast föregående gröna main-körning [48400809375](https://github.com/erland/mcp-lego-renderer/actions/runs/48400809375) på merge 62b5e528ed67cd2cd08da843021935bfecde33e5. Den tidigare REV3-baslinjen 48395144409 (20 769 110 bytes) är bevarad som historisk jämförelse. Faktiska före/efter-artefakter 16334456005 och 16334150803 hämtade, ZIP CRC PASS för båda.

| Mätetal | Main före | CLEANUP efter |
|---|---:|---:|
| Komprimerad production-artefakt (bytes enligt GitHub) | 20768987 | 4899381 |
| Antal filer | 638 | 251 |
| PNG-filer | 346 | 16 |
| PDF-filer | 9 | 7 |
| Produktionsverifieringssteg, sekunder | 265.886 | 227.945 |
| Production-jobbets loggspann, sekunder | 324.886 | 283.480 |
| Service-jobbets loggspann, sekunder | 102.413 | 93.997 |

Artefakt minskad 15 869 606 bytes (-76.41%); 330 färre PNG. Produktionstest -37.941 s (-14.27%), production-loggspann -41.406 s (-12.74%). Tider från faktiska loggtimestamps (start test-production.sh till start upload evidence; nya scriptet loggar 228 s), jobbloggspann första–sista tidsstämpel, inte kötid eller exakt workflow wall-clock. Enskilda körningar på olika runners, ingen statistisk prestandagaranti; service oförändrad och tid varierar naturligt. Service-artefakt 428159→429078 bytes.

### Regression och artefaktinnehåll
- Samtliga 7 kvarvarande PDF-filer hämtade och jämförda. 4 byte-identiska (core 7/8 sidor, small 14, borg 50). Small SHA-256 6a0e40717c4e177aab52dd7c5607c3c1a99c9dd35fa50e82261a984788a6b860, borg a64ef6bbd6d1d07c03fc5fec6307af072c205be7523487413492461e12866400 oförändrade. 3 CLI/dispatcher-PDF (7+8+7 sidor) har varierande interna ReportLab FormXob-namn och följande serialisering, men samtliga 22 sidor har exakt samma text, bildantal och pixelidentiska raster vid 108 dpi i oberoende PyMuPDF-jämförelse. PDF-metadata lika. Ingen garanti om byteidentitet mellan oberoende workerjobb med olika temporära sökvägar; ingen förändring av produktionskod. Samtliga 7 PDF-resultat oförändrade visuellt/textuellt. Samtliga 16 kvarvarande PNG-filer byte-identiska; samtliga CLI-manifestens artifact-byteantal och SHA-256 verifierade mot faktiskt innehåll.
- Small/borg report.json identiska i alla funktionsfält inklusive BOM, event, markeringsrespons, inbäddade bildantal och samtliga 22+63 render records/hashar; skillnader endast status, tider och borttagen style_evaluation. Borgs 47 inbäddade modellbilder pixelverifierade i CI, 42/42 partiella steg markerade, 5 all-new, 0 fallback; byte-identisk varm PDF fortfarande verifierad innan dubbletten tas bort. Core 22 render records identiska, endast reportstatus ändrad. CLI report jobs oförändrade. Transfer och dispatch PASS (PDF-artifacthash varierar enligt ovan), Compose-report exakt lika. Worker 13, core 30, release-scan tests 5 PASS; full service/production CI PASS.
- Ny materialregression PASS: svart 2209, transparent clear 1498 (ALPHA 128), metallic silver 2209 (METAL) markeringspixlar, alla på ny del enligt test, 6 unika renders 2.443 s; VALUE/materialsuffix bevarade. Inga preview-, overview-, style-, warm-PDF- eller interna rastercache-PNG kvar i ny framgångsrik artefakt. 16 relevanta PNG, 7 faktiska PDF och rapporter kvar. Inga ändrade workflows eller produktionsrenderingsfiler (verifierade blobhashar mot main).
- Befintlig begränsning: ingen ny visuell fullacceptans eller fysisk utskrift; ingen universal synlighetsgaranti. GitHub Actions varnar fortsatt för gamla Node.js 20-baserade actions som körs på 24; separat framtida underhåll, inte introducerat av CLEANUP. De gamla experimentens uttömmande jämförelser av alternativa stilar och faces-off körs inte längre; riktad produktionstest och befintliga enhetstester kvar enligt ägarens scope. Ingen release, deploy, Modal eller merge.

CLEANUP COMPLETE på verifierad kod. Endast dokumentations-/statuscommit vid avslut. Nästa CHANGE-002C efter ägarmerge av PR #55 och gröna senaste checks; befintliga livegrindar kvar.
