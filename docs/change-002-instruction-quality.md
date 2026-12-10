# CHANGE-002 – Tydligare och mer kompakta bygginstruktioner

## Beslut och avgränsning
Separat CHANGE för PDF-presentation i LEGO Renderer efter tekniskt godkänd DEV-013C; ingen ändring av Modellbyggaren, MPD-original, parser, Event, 47 expanderade steg, fysisk geometri, färg/BOM, MCP-verktyg, databas, artefaktversionering eller kostnadsgrind. Ändra inte ordning eller hitta på steg. Behåll nuvarande ReportLab/LDView och resursbudgetar; inga nya tjänster eller beroenden. Ingen release/deploy/Modal utan separat uttryckligt beslut. DEV-012/IMP-001F och AC-010 Studio kvar; detta är en förberedande plan, inte omprioritering av livegrindar.

## Baslinje
Källrevision 01acd40503845fdde98a3c7422885d73a9422054: renderer/adapters.py instructions() har en sida per event (tre delgrupper per sida), fasta kameror e.view, helmodellbild utan visuell skillnad, sex inventeringsrader per sida, generisk titel. Faktisk borg-100: 100 delar/47 events/50 A4-sidor; fyra 8-stegs torn (röd, blå, blå, röd), 7 BOM-grupper. På s. 40–48 skymmer tidigare delar delar av tillkommande murar. Se dev-013c-live-acceptance.md.

## Steg (ett per prompt)
- CHANGE-002A – Baslinje och presentationskontrakt. Syntetisk disponibel fixture med återanvändning/färgarv, occlusion och många delgrupper; kör befintlig verklig Linux-PDF/PNG, kontrollera sidantal/text/bilder/BOM, budget/determinism; mät renderantal/tid och visual review. Utforma intern presentation av step-paneler som refererar oförändrade events. Ingen produktionskod i A.
- CHANGE-002B – Markera nytillkomna delar och förbättra vyn. Prioritera enkel säker metod: använd samma projektionsmatris för hela modellen och eventets nya fysiska delar (via faktisk event/cumulative skillnad, multiset med full placement/matrix, inklusive delmodellmontering). Utvärdera kontur/kontrast eller separat tydlig placeringsvy; ingen färgförvanskning av BOM, inga osäkra pixelmasker eller positionsgissningar. Respektera uttrycklig ROTSTEP; eventuell alternativ vy måste vara deterministisk, begränsad, inte dölja ny geometri och förklara när sikt ej kan förbättras. Ingen obegränsad extra rendering, håll max_images/deadline/cache/byte/page budget. Vid osäkerhet behåll originalvy och tydlig delbild. Regression för identiska delar, överlapp, färgarv, rotsteg, nested subassembly, kalla/varma jobb. Verkliga bilder och visuell granskning.
- CHANGE-002C – Komprimera identiska delmodellinstruktioner. Endast presentation: exakt likvärdiga lokala eventsekvenser, resolved färg, delplacering, rotation och vy, inklusive nested barn; ingen gruppering bara på namn. Explicit antal och referens till varje originalinstans/monteringssteg, bevara varje parent-event och dess kumulativa geometri/ordning. Om likvärdighet eller läsbarhet inte kan visas, behåll separata sekvenser. För borg: två röda och två blå torn, mål 34 sidor före ytterligare layout (50 − 2 × 8), ej garanti. Bevara 47 events i manifest och 100 delar i BOM.
- CHANGE-002D – Kompakt A4-layout. Två eller flera enkla step-paneler endast om läsbarhet, delnamn, rubrik, sidnummer och bildstorlek kan bibehållas; större steg får egen sida. Kompakt inventory med flera kolumner, korrekt totalkvantitet, inga klippta namn. Modellnamn på omslag endast från betrodd bounded metadata om redan tillgängligt i renderkontrakt; annars behåll generisk titel och skjut upp separat kontraktsändring. Ingen rå MPD-meta eller användartext i LDView. Testa långa namn/många delgrupper och sidbudget.
- CHANGE-002D3 – Löpande PDF-stegnumrering (ägarbeslut efter D2): stort ensamt nummer, diskret delmodellreferens och samma nummer för fortsättningssidor, omslaget räknar presenterade steg; ingen ändrad intern numrering.
- CHANGE-002E – Integrerad offlineacceptans. Verklig Linux-rendering och PDF, jämför med A-baslinjen, maskinellt jämför eventtäckning/kvantitet/BOM och visuell granskning av alla sidor; gamla fixtures, ROTSTEP, nested/repeated/mixed colors, no sequence, limits/cancel/cache, worker/service/Compose/security regressions. Mät sidantal, renderantal/tid och bytes; inga regressionsgrindar sänkta. Dokumentera försämringar och rollback till tidigare release. Ny betald livekörning kräver separat beslut.

## Done-kriterier
Korrekt steg- och instanstäckning utan semantisk ändring, läsliga A4-sidor utan klippning, tydligt var nya delar ska placeras, ingen felaktig sammanslagning av olika färger/geometri/ROTSTEP, korrekt inventory, bibehållen deterministic output och alla budget-/säkerhetsgrindar. Använd actual artifacts och redovisa osäkerheter. Inget krav på fysisk byggbarhet eller full Studio-paritet. A–E planerade; ingen implementation i detta dokumentationssteg.

## Planacceptans 2026-12-09
Planen är tekniskt godkänd inom PR #52 efter IMP-003A–E och konsoliderad CI 48364855220. Inga presentationsförbättringar har implementerats ännu. CHANGE-002A är nästa utvecklingssteg efter merge. Tidigare livegrindar kvar. Sårbarhetsskanning sker separat veckovis/manuellt enligt IMP-003E; funktionella säkerhets- och integritetstester kvar.

## CHANGE-002A – genomförande
Se [baslinje och presentationskontrakt](change-002a-presentation-baseline.md). Syntetisk fixture och verklig Linux-karakterisering i befintligt production-jobb, inga nya workflows eller produktionsändringar. COMPLETE: verklig CI 48368293805 och lokal hash-/visuell granskning av alla 14 A4-sidor PASS för baslinjen. 14 delar, 10 events, 9 BOM-grupper, 17 unika renders. Se faktiska mätvärden och sidvisa observationer i baslinjedokumentet. B nästa efter merge av PR #53; ingen produktionslayout ändrad.

## CHANGE-002B – genomförande
Se [placeringsguider](change-002b-placement-guides.md). Ägarrevidering: nya delar i riktiga färger, tidigare delar i vald neutral grå, begränsad motsatt vy och orange endast explicit reserv; obligatoriska bilder först. Ingen osäker halo/transparent pipeline. C/D ännu inte implementerade. CI och visuell review pending.

Ägarbeslut REV2: ersätt dubbla modellbilder med en enda stor originalfärgad modellbild med markerade kanter på nya fysiska delar. Normal vy vid utebliven markering; samma ROTSTEP, oförändrade steg/BOM/ikoner. Se [REV2](change-002b-rev2-single-view.md). Tidigare neutral/orange metod ersätts. B fortsatt IN_PROGRESS.

REV2 COMPLETE med faktisk CI 48391209433, PDF/PNG-hashar och visuell review av 14 sidor; magenta/EdgeThickness=2 vald. Se [verifierat resultat](change-002b-rev2-single-view.md). REV3 avslutar B:s regression och dokumentationsavstämning före C; befintliga livegrindar kvar.

REV3: original DEV-013C borg-100 builder export reused as a regression fixture with exact source SHA-256 gate, real offline production PDF/PNG, independent step/BOM/image-placement checks and visible-response/fallback accounting. No further production implementation. See [REV3](change-002b-rev3-regression.md). B IN_PROGRESS pending CI and review.

REV3 och B COMPLETE på 7b52118/CI 48395144409: exakt borg-100, 50 A4-sidor, 47 inbäddade modellbilder pixelverifierade, 42 markerade events/0 fallback, visuell review PASS med dokumenterad siktbegränsning. Se [slutverifiering](change-002b-rev3-regression.md). C nästa efter merge; befintliga livegrindar kvar.

Ägarbeslut CHANGE-002B-CLEANUP före C: separera historisk visuell evidens från löpande automatiserad verifiering. Se [CI-förenkling](change-002b-cleanup.md). B:s godkända funktionalitet oförändrad; C väntar på cleanup CI.

CHANGE-002B-CLEANUP COMPLETE på 52433bc/CI 48401685908. Faktiska artefakter jämförda; -76,4% storlek, -14,3% observerad tid i produktionsverifieringssteg, PDF-sidinnehåll oförändrat och fulla regressioner PASS. Se [slutverifiering](change-002b-cleanup.md). C nästa efter merge av PR #55.

CHANGE-002C: exact recursive grouping of equivalent local sequences (not name-only), retained parent installation events, explicit total copies and group ID on each subassembly icon. [Implementation and acceptance](change-002c-grouping.md). Actual CI and visual PDF review pending.

CHANGE-002C COMPLETE: actual CI 48405172765 and 34+12 page PDF review PASS; all original event coverage/BOM preserved, representative build copies and mount references checked, image placements/hash equality with earlier PDF on all retained pages. See [final verification](change-002c-grouping.md). D next after merge PR #56.

CHANGE-002D: konservativ A4-plan med två enkla paneler i samma kontext, större steg och monteringar helsida, tydligt byggantal och tvåkolumns fysisk inventory. [Implementation och verifiering](change-002d-compact-layout.md). CI och verklig PDF-granskning pending.

CHANGE-002D COMPLETE på a081d28/CI 48452941258. Faktiska PDF:er 34→24 borg, 12→9 small, 7→5 basic, 8→6 repeated; samtliga 184 bildplaceringar pixelidentiska i ordning. Full CI och visuell review PASS; maxnamn verifierat via enhetstest och fontgeometri, ej verklig extremfixture. [Slutverifiering](change-002d-compact-layout.md). Nästa E efter merge PR #57.

CHANGE-002D2 (ägarbeslut före E): svensk PDF-standard, inramad delruta, visuellt tydligare lokalt stegnummer, officiella engelska färgnamn från betrodd LDConfig och kod i parentes (ägarrevidering), delidentifierare utan .dat med variantsuffix kvar. Delmodellreferenser i stället för interna modellfilnamn. D:s sidplan/bilder/byggordning och fysiska BOM oförändrade. [D2](change-002d2-swedish-instructions.md), CI/PDF review pending.

CHANGE-002D2 COMPLETE på 99614f7/CI 48458741410: svenska faktiska PDF:er med engelska officiella färgnamn, ramar, stegnummer och delidentifierare. Samma 24/9/5/6 sidor; samtliga 184 bildplaceringar pixel- och positionsidentiska, fysisk BOM och eventtäckning kvar. Full CI och visuell review PASS. [Slutverifiering](change-002d2-swedish-instructions.md). E efter merge PR #58.

CHANGE-002D2 REV2 före merge av PR #58: ägaren förenklar delrutan och dellistan till antal + delidentifierare + engelskt färgnamn, fet kvantitet, kod endast fallback/tvetydighet. Ta bort redundant stegmetadata; fortsättningsindikering enbart för delat steg, stort byggantal kvar. Innehållsanpassad ramhöjd, oförändrad sidplan och bildplacering. D2 återöppnad; ny full CI/PDF review krävs före E.

CHANGE-002D2 REV2 COMPLETE på e9e2dbe/CI 48463126280: faktiska PDF:er granskade, 67 innehållsanpassade ramar, 110 feta delkvantiteter, fortsättningsindikering endast vid delat steg, samtliga 184 bildplaceringar pixel- och positionsidentiska, samma sidantal och fysisk BOM/eventtäckning. [Slutverifiering REV2](change-002d2-swedish-instructions.md). E efter merge PR #58.

CHANGE-002D3: ägaren ersätter lokal stegnumrering i PDF med löpande 1..N efter befintlig presenterad byggordning, utan Steg/Huvudmodell. Delmodell ID diskret till höger, totalt byggantal och fortsättningsindikering kvar. Omslag räknar presenterade steg (borg 31, small 8). Sidplan, bilder, fysiska delar och intern MPD/event-numrering oförändrade. [D3](change-002d3-global-step-numbering.md), CI/PDF review pending.

CHANGE-002D3: första CI 48478559982 PASS, faktiska PDF:er uppfyller nummerföljd, omslag, gruppreferenser, bildidentitet och fysisk BOM. Visuell review visar nästan noll marginal mellan nedre kompakt stegnummer och avskiljare. Samma PR korrigerar kompakt baslinje 6 pt ned och lägger till faktisk PDF-geometrikontroll. Ny full CI/PDF review krävs före COMPLETE.

CHANGE-002D3 COMPLETE på ab0f575/CI 48480201146: faktisk marginal 6,46 pt på samtliga 21 tvåpanelsidor, endast kompakta stegrubriker flyttade 6 pt. Samtliga 184 bildplaceringar, 67 ramar, sidplan, intern byggordning och fysisk BOM bevarade. Omslag och löpnummer verifierade i faktiska PDF:er. [Slutverifiering](change-002d3-global-step-numbering.md). E efter merge PR #59.

CHANGE-002D3 REV2: ägaren tar bort rutintexterna Alla visade delar är nya och Nya delar: magenta kantmarkering. Behåll undantagsvarningar för utebliven/osynlig markering, all bilddata, sidplan, intern status och fysisk BOM. Samma PR #59, ny CI/PDF review krävs före COMPLETE.

CHANGE-002D3 REV2 COMPLETE på 29ebad9/CI 48482139732: 67 rutintexter borttagna, övriga textspans och bild-/ramgeometri exakt lika, fysisk BOM och marginal 6,46 pt kvar. Båda fallback-varningar verifierade i riktade PDF-draw-tester med fake raster, inga fallback-fall i normala verkliga modeller. [Slutverifiering REV2](change-002d3-global-step-numbering.md). E efter merge PR #59.

CHANGE-002E: integrerad offlineacceptans startad efter merge PR #59. Befintliga grindar kvar; kompletterande verklig nästlad/färgarvad fixture med 14 BOM-grupper, fem chunks, två dellistsidor och kontrollerade fallback-fall med verkliga originalbilder. Ingen produktionskod ändrad. [Acceptans](change-002e-offline-acceptance.md), full CI/PDF review/baslinjejämförelse pending.

CHANGE-002E COMPLETE på a4e4e2e/CI 48490509187: 8 faktiska PDF:er/76 sidor, 60 distinkta sidor visuellt granskade, alla 60 tidigare sidor pixelidentiska med main, 184 tidigare bildplaceringar och fysisk BOM bevarade. Ny nästlad fixture med 23 delar, 15 originalevents/11 presenterade, 16 sidor och 14 BOM-grupper samt kontrollerad fallback PASS. A 14→9 sidor (+14,8% PDF-byte), borg B 50→24 sidor, 150→104 requests. [Slutacceptans](change-002e-offline-acceptance.md) innehåller begränsningar och rollback. Samtliga CHANGE-002-steg offline COMPLETE; separat beslut om release/live efter merge PR #60.
