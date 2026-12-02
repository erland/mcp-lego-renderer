# DEV-003 – gemensam renderingskärna

**Status: COMPLETE – faktisk Linux-regression och visuell granskning godkända för DEV-003:s avgränsade testfall.** Historiken nedan bevaras; se slutverifieringen. DEV-001 och DEV-002 förblir COMPLETE.

## Leverans

- `renderer/core.py`: konservativ parser, officiellt bibliotekindex, färgarv, matris- och koordinatkomposition, cykel- och djupkontroll, expansionsbudget, separata derivat, stegmanifest och BOM. Alla delmodellinstanser behåller egna händelse-ID:n; delmodeller byggs före installation i befintliga steg. Ingen omordning av angivna steg.
- `renderer/adapters.py`: isolerad LDView-process per render med fast argumentuppsättning, bildkontroller, intern rendercache och ReportLab-layout från samma manifest. Vit bakgrund och bildmarginal är kandidater för verkligt test; inga godtyckliga sökvägar/flaggar från MPD. Sökbar PDF med omslag, byggsteg, delillustrationer och komplett dellista.
- `tests/core/`: 21 parser-/manifesttester, 3 layout-/felhanteringstester med syntetiska bilder och ny verklig Linux-regression. Testmodell med återanvänd delmodell, nedärvd röd/gul färg och ROTSTEP REL/ABS/ADD/END.
- CI: bygger inte en tredje image; samma redan byggda DEV-002-image kör kärnan offline, med källkod monterad read-only. Timeout för PDF-workflow höjd till 40 min för den tidigare observerade långsamma APT-servern. Ingen ändring av låsta Ubuntu/LDView/LDraw-beroenden eller tidigare PoC-kod; ingen beständig cache mellan körningar.

## Lokala verifieringar

| Kontroll | Resultat |
|---|---|
| `python -m unittest discover -s tests/core -v` | PASS, 24 tester |
| `python -m unittest discover -s poc/tests -v` | PASS, 3 tester |
| `python pdf-poc/tests.py` | PASS, 3 tester |
| Python compileall | PASS |
| Verklig LDView PNG och PDF från nya kärnan | NOT_RUN |
| Visuell kontroll av alla sidor och ROTSTEP | NOT_RUN |

Syntetiska bibliotekposter är endast enhetstestdata; layouttesternas bilder är avsiktligt artificiella. De bevisar inte geometri. Lokal körmiljö saknar Docker, LDView och officiellt bibliotek. Källan är bifogad projekt-ZIP med DEV-001/002 COMPLETE. För in uppdaterad ZIP i aktuell PR #1 om den fortfarande är öppen, annars ny PR mot aktuell main; kontrollera diff innan commit. GitHub Actions måste passera för exakt ändring.

## Obligatorisk CI-gate före COMPLETE

1. Tidigare DEV-001 och DEV-002 regressionstest PASS och nya 24 tester PASS i samma versionslåsta Linux-miljö.
2. Verklig PNG för ursprungliga modellen, färgkontroll och rotstep-bild skild från kontrollbild; PDF 7 sidor.
3. Ny modell med upprepad delmodell: 5 delar, BOM 1 blå platta + 2 röda + 2 gula 3004, 6 steghändelser, PDF 8 sidor. Granska alla sidor och rotationernas riktning mot angiven ROTSTEP. Bildskillnad ensam bevisar inte korrekt kamerariktning.
4. Modell utan verklig byggsekvens renderas men PDF avvisas innan backend används. Kontrollera dokumenterad logg, källhash, bildhash och PDF-hash. Ingen simulerad PASS.
5. Åtgärda fel inom DEV-003, dokumentera verklig run/artifact-ID och uppdatera work-status först vid PASS. DEV-004 får inte påbörjas innan dess.

## Avgränsningar och beslut

Se `renderer/README.md` för exakt dialekt och gränser. MLCad-dokumentets matrisformel har använts för ROTSTEP (REL/ABS/ADD/END); kompatibilitet med LDViews faktiska kamerakonvention är ännu inte visuellt verifierad. Förhandsvisning använder grå root-färg 7 när färg 16 inte har förälder; type-1 24 avvisas. Den signerade/hash-låsta officiella delgeometrin är en betrodd runtime-resurs; parsern räknar bibliotekets delreferenser, inte en officiell shortcuts fysiska komponenter. Anpassning till eventuella Studio-specifika kommandon kräver explicit beslut, inte tyst acceptans. Produktions-CLI, hårda CPU/minnes/outputkvoter, fullständig artefaktmanifestpublicering och isoleringskontroller återstår i DEV-004 och efterföljande steg. Ingen Modal, ingen MCP eller ändring av Modellbyggaren. Ingen publik distribution av bibliotek eller binärer.

## REPAIR-01 – PDF thumbnail dimensions

CI #12 (https://github.com/erland/mcp-lego-renderer/actions/runs/46654909002) failed during DEV-003 real PDF generation; DEV-001 #24 and DEV-002 PoC passed, all 24 core unit tests passed. Downloaded evidence artifact 15492447732 (ZIP SHA-256 f9b278ed0106be31c1b8c6945381a182bc6b6b8217973f41fb4f6173f499e592) contains four successful core render PNGs at 1000x800; first 512x512 thumbnail rejected for wrong PNG format or size. Failed snapshot was removed with tempdir, so actual rejected format/dimensions and exact upstream cause are unknown. Use already demonstrated 1000x800 for all PDF source images, including part illustrations and BOM; layout fits proportionally into its available box without stretching. Keep strict PNG and dimension checks; include expected and actual format/dimensions in error. Add mock negative test for dimension mismatch and layout test ensuring consistent source size. Arbitrary requested dimensions still fail closed if LDView disagrees; comprehensive size matrix belongs to DEV-004. No change to parser, rotation handling, or previous PoC. Real PNG/PDF regression and visual review remain mandatory; DEV-003 not COMPLETE. New CI must verify the repair.


## Slutverifiering – 2026-12-01

- Verifierad PR-head: `22930a808b7583827324804036eb819c4c93d980`. Testad merge-revision enligt artefaktens ci-revision.txt: `6b6daa020eb7ecf79d54eb76b29b338dc0f6c30e`. Samma Git-tree: `f534d47c1ef8b24b8295afd13a419c345c7837f5`.
- DEV-001 regression #26: https://github.com/erland/mcp-lego-renderer/actions/runs/46663246200 – success. DEV-002 och DEV-003 #14: https://github.com/erland/mcp-lego-renderer/actions/runs/46663246137 – success; 25 kärntester PASS (inklusive REPAIR-01:s nya negativa dimensionskontroll), tidigare PDF-PoC PASS, verkliga PNG/PDF-regressioner PASS. Verifierat i offline Linux-container med tidigare låsta beroenden.
- Evidens: https://github.com/erland/mcp-lego-renderer/actions/runs/46663246137/artifacts/15496655419 (108 filer, 2614251 bytes, till 2026-12-15). ZIP SHA-256 `edec6260ce4cef96dca1e795de3cfc2a4a24b5329541138e2621adb10fe2d07a`; matchar GitHub, CRC PASS. Samtliga 16 kärn-PNG i manifestet kontrollerade mot SHA-256, 1000x800 och vit bakgrund. Samtliga granskade visuellt: delar, delmodeller, färger, vyer och marginaler; inga synliga avklippningar.
- Originalmodell: källhash i CI-rapport `b4213ef6ee01dc2611bb1b69e79eb3b9eebf9a168573b54ea4da7dd09aaca738`, samma som DEV-002. Faktisk PDF SHA-256 `95e3b41a8afbd509ef950f9b81a92fe5dda958ef961b76763e03c587a0aeb1f4` matchar rapport. Oberoende omrendering av alla 7 sidor och textkontroll PASS: omslag; blå platta; röd 2x2; gul delmodell steg 1/2; installation; BOM 1 blå 3020, 1 röd 3003, 2 gula 3004. Stegordning 1,2,1,2,4 kumulativa delar i respektive modellkontext. REL-vyn flyttar den röda klossen från vänster till höger i den asymmetriska kontrollbilden, i överensstämmelse med den angivna Y90-rotationen. Slutmodellens vy motsvarar detta.
- Upprepad delmodell: faktisk repeated.pdf SHA-256 `03dd9b302a47c4fef1cfd6fb911c2ac518c80eae43ec02e3f7a50a3cf8c5bfc3` beräknad efter nedladdning. Oberoende omrendering och visuell granskning av alla 8 sidor PASS: röd och gul delmodell har separata instanser, ärvda färger och egna två byggsteg; båda installeras först efter dessa. BOM 1 blå 3020, 2 röda 3004, 2 gula 3004. ABS 20/30/0 ger lägre vinkel, ADD Y45 ger en smalare sidovy, REL Y90 på huvudmodellen vänder den synliga ordningen av röd/gul stapel. END utan efterföljande geometri materialiseras inte som extra steg; återställningen täcks av enhetstest. Detta är visuell acceptans av testfallen, inte bevis för exakt pixelparitet med alla MLCad/Studio-vyer.
- Ingen byggsekvens: verklig no-steps.png visuellt granskad (blå platta och röd kloss); PDF avvisad med BUILD_SEQUENCE_REQUIRED, ingen partiell PDF. Layouttest bekräftar att backend inte anropas för sådan PDF.
- REPAIR-01: gemensamt 1000x800-källformat för PDF löser den observerade dimensionsavvikelsen; strikt kontroll av format/dimensioner kvar. Exakt upstreamorsak till 512x512-felet inte fastställd. Övriga begärda bildstorlekar är ännu inte realverifierade; hanteras i DEV-004. 
- Presentationsobservation: originalmodellens installationsikon visar en gul stapel med etiketten colour 7 (överordnad default-färg, inte den explicita gula färgen på delarna). BOM och geometri är korrekta; märk delmodell separat från fysisk färg i produktionslayouten. Omslag och sista byggsteg kan visa olika perspektiv enligt avsedda matriser. Inga blockerande visuella avvikelser i dessa fixtures.
- DEV-003 COMPLETE för kärna och fastställda regressionsfall. Ingen generell garanti för fysisk byggbarhet, full Studio-paritet, valfri bilddimension eller produktionssäker resursisolering. DEV-004 ansvarar för produktions-CLI, artefaktmanifest, resurs-/outputkvoter, bildstorlekstest och tydligare delmodelletiketter. Ingen Modal eller MCP-drift. Completion-commit ändrar endast status och dokumentation.
