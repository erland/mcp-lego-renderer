# DEV-003 – gemensam renderingskärna

**Status: BLOCKED – implementation och lokala tester klara; verklig Linux-regression och visuell granskning återstår.** DEV-001 och DEV-002 förblir COMPLETE enligt tidigare verifiering. Ingen ny faktisk 3D-rendering påstås här.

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
