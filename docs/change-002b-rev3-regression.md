# CHANGE-002B-REV3 – Större regression och dokumentationsavstämning

Bas: cbbc5b7ab28cf2fb4ca1f1f446a916aece6ce006, full CI 48392999514 PASS. Produktionsfiler renderer/adapters.py (Git blob a9e34b6446aa8504a7d15e8c0925c40779738588) och renderer/presentation.py (da50c9d0d95fc64ce58991f6c86310f37a8447c2) identiska med verifierad REV2 a38c502. Ingen ändring av produktionskod eller stil; #FF00FF / EdgeThickness=2.

## Större offlinefixture
Ägaren bad uttryckligen använda borg-100 om möjligt i CI. Återanvändning av den syntetiska DEV-013C-acceptansmodell som tidigare genererades med LEGO Modellbyggaren v1.3.0; hämtad från tidigare filbiblioteksartefakt borg-100.mpd. Endast testmodellen (geometri och allmänna modellkommentarer), inga privata model-/version-/job-UUID, promptmetadata eller signerade länkar. Incheckad som tests/core/borg-100.mpd; originalfilen hos ägaren ändras inte. Textåtergivningen återställde en avslutande LF enligt känd storlek; obligatorisk exakt byte- och SHA-256-grind i CI före preflight: 2455 bytes, 9bc1810fc47f209f05236dc14aeb92eba4ce9492158118de72fa554093f08df3 (från dev-013c-live-acceptance.md). Ingen påstådd ny hashverifiering innan körning.

Testet kör befintlig produktionsimage nätverksisolerat i deploy/test-production.sh (inga nya workflows/deps). Oberoende fixture-oracle för 100 delar, 47 events, 15 huvudsteg och fyra 8-stegs torn (röd/blå/blå/röd), 7 BOM-grupper. 50 A4-sidor: omslag, 47 stegsidor, två inventory. Kontroll av alla rubriker, delikoner/kvantitet/färg, kumulativt antal, fysisk tillkomst, färgarv, originalgeometri och föreskriven kamera, exakt en modellbild per stegsida utöver ikonerna. Kontroll av att faktiskt inbäddade modellbilder i PDF pixelmatchar valda renderingsbilder (Poppler-extraktion), 42 partiella event försöks, 5 all-new. Alla 28 lokala partiella tornsteg ska ha observerad magentarespons; minst en huvudmodellrespons. Helt skymda huvudsteg kan legitimt visa normalbild med explicit notis, redovisas per sida; inga falska påståenden om att alla fysiska delar är synliga. Faktiska budget-/renderfel i detta avgränsade test är blockerande. Byte-identisk varm PDF, renderstatistik, source/PDF/PNG-hashar, 50 sidbilder och fem översikter i worker/output/borg-regression. Ingen ny betald körning, ingen release/deploy.

## Avstämning
FR-005/ADR-002/README/renderer README uppdaterade till ägarens accepterade enkelbildsmetod; tidigare guidebeskrivningar historiska. AC-002/AC-003 och alla gamla grindar kvar; ingen garanti för mekanisk byggbarhet eller full Studio-paritet. C/D/E ej startade. DEV-012/IMP-001F/AC-010 kvar. REV3 och B markeras COMPLETE först efter full CI PASS och granskning av faktisk borg-PDF, särskilt tidigare siktproblem på s. 40–48 och eventuella fallback-sidor. Om resultatet visar blockerande problem görs separat REPAIR före completion. Ingen skarp release, deploy eller Modal.

## Verifierat resultat 2026-12-09 – REV3 och B COMPLETE

Exakt verifierad head: `7b52118e1704bcb9c965badb6745f54e72d2bae0`. [CI 48395144409](https://github.com/erland/mcp-lego-renderer/actions/runs/48395144409) completed success, service 148629386222 och production 148629386763 success. [Production artifact 16330544385](https://github.com/erland/mcp-lego-renderer/actions/runs/48395144409/artifacts/16330544385) faktiskt hämtad. Originalet borg-100.mpd återhämtat som råfil från ägarens filbibliotek: 2455 bytes, oberoende SHA-256 9bc1810fc47f209f05236dc14aeb92eba4ce9492158118de72fa554093f08df3; oberoende Git blob SHA-1 f6d98d86bf40ec8063322ee0368a442f14d51b4b matchar GitHub-fixturen. CI:s exakta byte-/SHA-grind PASS. Ingen ändring av originalet.

Faktisk PDF SHA-256 a64ef6bbd6d1d07c03fc5fec6307af072c205be7523487413492461e12866400, byte-identisk warm.pdf, 2414118 bytes. 63/63 PNG-hashar verifierade lokalt mot report.json. Oberoende PyMuPDF-kontroll: 50 A4-sidor, bildplaceringar exakt enligt rapport, samtliga bildrektanglar inom sidan; alla 47 faktiska inbäddade modellbilder RGB-pixelidentiska med respektive vald SHA-verifierad LDView-PNG. CI verifierar dessutom 100 fysiska delar, 47 events, 7 BOM-grupper, exakt eventordning, färgarv, geometri, ikon/kvantitet, prescribed view, 42 markeringsförsök och Poppler-extraktion. 42/42 partiella events har synlig exakt magentarespons; 5 all-new, 0 fallback. Min/max observerad respons 1550/16934 pixlar. REV1 och REV2-regressioner PASS igen; REV2 small-fixture PDF-hash oförändrad.

### Visuell review
Alla 50 sidor oberoende rasteriserade och granskade via fem översikter; s.40–48 dessutom i större modellutsnitt. Omslag och inventory normal färg, inga observerade klippningar/överlapp; läsbar delinformation. S.4–11, 13–20, 22–29, 31–38 upprepade tornsekvenser med röda/blå och vita tillägg; markerade knoppar och kanter, rätt tidigare färger. Monterade torn s.12/21/30/39 markerade. S.40–48 (huvudsteg 7–15) grå murar: magenta skiljer tillkommande grå från tidigare grå; alla nio responsiva. S.43 är svagast (1550 px); delar av muren skymda av främre blå tornet, även partiell skymning i andra mursteg. Ingen säker räkning av helt skymda individuella bitar från pixeltestet; markeringsrespons innebär inte full visibility. Kamerabegränsningen är dokumenterad och accepterad för best-effort, föreskriven-vy-scope, ingen ändring av ROTSTEP eller gissad byggordning. Automatisk kameraväljare ingår inte. Fysisk utskrift och alla specialmaterial/geometrier ej uttömmande verifierade. Magenta och EdgeThickness=2 behålls; bredden påverkar även vanliga kantlinjer. Stort tomrum på enklare steg och upprepade torn väntar på C/D. Ingen blockerande defekt observerad inom ägarens scope.

| PDF-sida | Huvudsteg | Nya delar | Nya markeringspixlar |
|---:|---:|---:|---:|
|40|7|3|2758|
|41|8|2|2969|
|42|9|3|2814|
|43|10|3|1550|
|44|11|2|2450|
|45|12|3|2787|
|46|13|3|2760|
|47|14|2|2957|
|48|15|3|2810|

### Faktisk prestanda
Borg: 150 requests, 63 unika renders, 87 cacheträffar kall, 3240529 cachebytes, 49.508 s kall; varm 150 cacheträffar, 0 nya renders, 2.949 s, byte-identisk PDF. Inom befintliga 500 render/300 s/192 MiB/400 sidor. Tidigare live DEV-013C PDF 50 sidor 2248282 bytes: ny PDF +165836 bytes (+7.4%); tidigare Modal-jobbtid 27.584 s är inte jämförbar med lokal CI-tid. Ingen dubbelbilds-borg-mätning. Små fixture i samma CI 22 unika/41 requests, 11.917 s kall/0.964 s varm, jämfört med tidigare 7.225/0.518 s, exakt samma PDF-hash; visar miljövariation, inte förändrad kod. Inga prestandagarantier eller nya budgetgrindar.

Bedömning: REV3 och CHANGE-002B COMPLETE inom avgränsad offlineacceptans; FR-005 och ADR-002 stämmer med faktisk kod. Produktionskod oförändrad från verifierad REV2. Dokumentations-/statustillägg endast. PR #54 behålls öppen, ägaren mergar efter grön latest CI. CHANGE-002C nästa efter merge: exakt likvärdiga delmodellsekvenser, inte enbart namn; teoretiskt 50→34 sidor för borg genom gruppering av två röda och två blå åttastegstorn, ej ännu verifierat. DEV-012/IMP-001F/AC-010/Studio och övriga livegrindar kvar. Ingen release, deploy eller Modal.
