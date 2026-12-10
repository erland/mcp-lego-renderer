# CHANGE-002D3 – Löpande PDF-stegnumrering

Bas a6a17d4d816040f79a71a3d11340552fcde21aa7, mergad PR #58 och grön main CI 48476787127. Ägarbeslut efter D2 REV2, före E. Endast PDF-presentation.

## Beslut
- Ett löpnummer per presenterat event: befintligt index i `shown`/`planned` + 1, ingen ny sortering eller numrering av originalets Event.number. Samma nummer för alla chunks av ett event; (1/2), (2/2) etc. endast när n>1. Numret är stort (30 pt kompakt, 32 pt helsida), ensamt, fetstil, uppe till vänster. Ingen Steg- eller Huvudmodell-rubrik.
- Delmodellens befintliga stabila ID (Delmodell N) diskret högerställt i 10 pt; på egen rad under oförändrat 25 pt totalt byggantal när flera exemplar, annars på rubrikens baslinje. Delkvantiteter fortsatt per exemplar. Delmodellreferenser i monteringsetiketter oförändrade. Inga nya instanser eller ändrade grupp-ID.
- Omslagets stegantal = len(shown) (unika presenterade events, inte paneler/chunks, inte expanderade events). Borg 31 i stället för 47; small 8 i stället för 10. Sidplan, bildstorlek/placering, ram, etiketter och dellista oförändrade. Ingen ny dependency, renderingsanrop, API/CLI/manifest/CSV-ändring eller input-meta. Intern numrering kvar, även worker step-index. Ingen release/deploy/Modal.

## Acceptans
Faktiska Linux/CI PDF-regressioner: oberoende orakel verifierar exakta globala rubriker och grupp/byggantal, ingen Steg N/Huvudmodell, inga överflödiga fortsättningar. Borg 1..31 i ordning över 24 sidor, 47 expanderade events/100 fysiska delar; small 1,2(1/2),2(2/2),3,4,5,6,7,8 över 9 sidor och 10 originalevents/14 delar. Basic 1..5 och repeated 1..6 (5/6 sidor); single-copy grupper också kontrolleras. Befintliga eventordning, lokala delkvantiteter, monteringsreferenser, fysisk BOM, 31 inbäddade borgmodellbilder, markering/ROTSTEP, warm byte-identitet, budgetar och säkerhetsgrindar kvar. Jämför verkliga PDF-artefakter med D2 REV2, samtliga 184 bildplaceringar och 67 ramar förväntat oförändrade; kontrollera visuell läsbarhet, sifferstorlek och delmodellreferens utan kollision, inklusive övre/nedre panel, fortsättningar, omslag och monteringssteg. Ingen ny tillfällig preview-artefakt i ordinarie CI.

Status IMPLEMENTED_PENDING_CI_AND_PDF_REVIEW. E separat efter godkänd D3 och merge; tidigare livegrindar kvar.

## Faktisk verifiering av första D3-revisionen och avgränsad layoutreparation

CI 48478559982 (production 148920215259, service 148920214920) PASS på 868b7bcef5bbcda69c03398164efd68b7133d8e1. Faktiska produktionsartefakter 16367939665 och main-baslinjen 16368666730 (CI 48476787127) hämtade och CRC-verifierade. Sju PDF:er/60 A4-sidor: 67 stegrubriker och ramar, alla 184 bildplaceringar exakt lika i ordning, pixeldata, dimension och geometri; samtliga vektorramar/avskiljare och text utanför ändrade rubriker/omslag oförändrade. 16 duplicerade CLI/dispatcher-sidor pixel- och textidentiska med core (108 dpi, separata PDF-instansieringar). Alla 16 PNG och tre BOM-CSV byteidentiska; 85 render records identiska. Borg och small rapportdata identiska utom PDF-hash/bytes och kall/varm tid.

Borg 24 sidor, löpnummer 1..31, omslag 31 steg; 47 expanderade events täcks, 100 fysiska delar/7 BOM-grupper, 28 markerade events/3 helt nya/0 fallback, 31 inbäddade modellbilder verifierade. Monteringsreferenser i steg 11/20/21/22 = Delmodell 1/2/2/1. Small 9 sidor, 8 presenterade steg, rubriker 1, 2 (1/2), 2 (2/2), 3, 4, 5, 6, 7, 8; 10 expanderade events, 14 fysiska delar/9 BOM-grupper. Basic 1..5 och repeated 1..6; samma 5/6 sidor. 39 core- och 13 worker-enhetstester samt full CI PASS. 44 distinkta sidor rasteriserade och visuellt granskade. Ingen överlappning mellan text och bilder; Helvetica-Bold 30/32 pt nummer, 25 pt byggantal och 10 pt Delmodell. PyMuPDF:s fulla fontmetrikboxar för 2x/Delmodell överlappar något (18 tillfällen) men faktiskt Poppler-ordbox har 2,645 pt mellan dem och renderad text är tydligt separerad.

**Layoutbrist i första revisionen:** på tvåpanelsidor ligger den nedre siffran nästan direkt vid den föregående panelens avskiljare (y=422 pt). Poppler ordgräns yMin=422,46 pt, i högupplöst rendering ca 0,25–0,75 pt från linjens mitt. Detta är inte önskad visuell marginal. D3 lämnas därför IN_PROGRESS trots godkänd tidigare CI och semantik. Korrigering i samma PR: flytta de båda kompakta rubrikernas baslinje 6 pt ned (top-28 i stället för top-22); helsidesrubrik, avskiljare, delrutor, modellbilder, sidplan och all semantik kvar. Lägg till oberoende Poppler-ordboxkontroll på verkliga tvåpanelsidor: nedre stegsiffrans yMin minst 427 pt (5 pt från linjemitt), båda rubriker exakt 360 pt isär. Ny CI/PDF-granskning krävs för den ändrade revisionen innan COMPLETE.

Mätningar från första D3-revisionen vs main (inte benchmark): borg PDF 2393528→2392974 byte; small 1063030→1062830 byte. Borg 104 requests/63 unique, kall 28,782→36,380 s, varm 1,402→1,807 s; small 36/22, kall 7,078→8,849 s, varm 0,502→0,650 s. Cacheinnehåll och renderingsarbete oförändrat, warm byteidentitet kvar. Inga ytterligare renderingsanrop eller beroenden. Ingen release, deploy, Modal eller merge. Tidigare kameraskymning och ej testad fysisk utskrift/byggbarhet kvar.

## Slutverifiering efter marginalkorrigering – COMPLETE 2026-12-10

Verifierad implementation `ab0f5751317187ecc686d86e0b596276a3b7576f`. [CI 48480201146](https://github.com/erland/mcp-lego-renderer/actions/runs/48480201146) success: production 148925613940 och service 148925613563. 39 core-, 13 worker- och 5 release-enhetstester PASS, inklusive nya faktiska Poppler-geometrikontrollen i PDF-regressionen; full integration PASS. Produktionsartefakt 16369907180 (4 887 556 byte), första D3-revision 16367939665 och main-baslinje 16368666730 hämtade; CRC PASS i alla tre ZIP.

### Oberoende kontroll av korrigerad PDF
- Sju faktiska PDF-filer/60 A4-sidor: alla 67 rubriker uppvisar samma text och ordning som den första D3-revisionen. Alla 21 tvåpanelsidor uppmätta med Poppler -bbox: nedre numrets yMin 428,46 pt, linjens mitt 422 pt, marginal 6,46 pt (tidigare 0,46 pt). Kravet minst 5 pt uppfylls i samtliga fall. Övre och nedre nummer exakt 360 pt isär. Alla 94 flyttade textspans är kompakta rubrikelement (stegnummer, byggantal eller delmodellreferens), exakt 6 pt ned; inga andra textspans ändrade. 18 flyttade upprepningsrubriker har tydligt separerade faktiska Poppler-ordboxar för byggantal och referens. Renderad pixeljämförelse vid 108 dpi: ändringar endast i de två rubrikområdena på berörda sidor; övriga 39 sidor exakt pixelidentiska med första D3. Visuell granskning av korrigerad kompakt sida och förstorat verkligt före/efter-utsnitt bekräftar marginal och läsbarhet. Den tidigare visuella granskningen av alla 44 distinkta sidor gäller fortsatt utanför de avgränsade rubrikområdena.
- Jämfört med mergad D2: alla 184 bildplaceringars ordning, dimensioner, geometri och dekodade pixeldata identiska; alla 67 delrutor och övrig vektorgeometri identiska. Text utanför rubriker och omslag identisk. Ingen text/bild-överlappning eller text utanför sidan. 16 duplicerade CLI/dispatcher-sidor pixel- och textidentiska med motsvarande core-sidor. Samtliga 16 kvarvarande PNG-filer och tre BOM-CSV byteidentiska; 85 render records identiska. Borg och small rapportdata identiska mot main utom PDF-hash/bytes och kall/varm tid.
- Borg: 24 sidor, löpnummer 1..31, omslag 31 steg, 47 interna expanderade events täcks, 100 fysiska delar/7 BOM-grupper. Samma 28 markerade/3 helt nya/0 fallback, samtliga 31 modellbilder pixelverifierade även av CI. Small: 9 sidor, omslag 8 steg, 1, 2 (1/2), 2 (2/2), 3..8, 10 interna events, 14 fysiska delar/9 BOM-grupper. Basic 1..5 och repeated 1..6 (5/6 sidor); alla monteringsreferenser, fortsättningsindikeringar och byggantal bibehållna. Inga nya rendereranrop eller beroenden. Warm PDF-byteidentitet i samma backend kvar.

### Faktisk effekt mot mergad D2 (CI 48476787127)
| Mätetal | Borg före | Borg efter | Small före | Small efter |
|---|---:|---:|---:|---:|
| PDF-sidor | 24 | 24 | 9 | 9 |
| PDF-byte | 2393528 | 2392972 | 1063030 | 1062832 |
| Render requests | 104 | 104 | 36 | 36 |
| Unika renderingar | 63 | 63 | 22 | 22 |
| Kall tid (s) | 28.782 | 29.359 | 7.078 | 7.288 |
| Varm tid (s) | 1.402 | 1.431 | 0.502 | 0.512 |

SHA256 verifierad mot faktiska PDF-bytes: borg d84bd95da71bc39cdc24b830b101d1adb1d4d75352c74f0bfc6369e05fbfd8a6, small 360b617b5a88930a28e341b25341b6a05326e01fd36c055bb95ddc16bb6434e1. Enskilda CI-tider är inte benchmark. Renderingsarbete/cache oförändrat. Fysisk utskrift/byggbarhet, tidigare kameraskymning och ytterligare extrem-/nested-fixtures kvar som tidigare begränsningar; inte blockerande för D3.

CHANGE-002D3 COMPLETE. Avslutscommit endast dokumentation/status. Nästa CHANGE-002E efter ägarmerge PR #59 och senaste gröna checks. Ingen release, deploy, Modal eller merge.

## REV2 – ta bort rutintexter (ägarbeslut före merge)
Ta bort de synliga rutintexterna `Alla visade delar är nya` och `Nya delar: magenta kantmarkering` (även engelska motsvarigheter) i både kompakt och helsidespanel. Bevara `Kantmarkering kunde inte visas` och `Kantmarkering syns inte i denna vy` när respektive fallback inträffar enligt FR-005. PDF-lagrets marker_note filtrerar endast de två normala statusarna. Intern status, renderingsval, markering, bildplacering, ramar, avskiljare, sidfot, sidnumrering, löpnummer, omslag, byggantal och fysisk BOM oförändrade. Ingen ny dependency eller rendereranrop. Tidigare slutverifiering ab0f575/CI 48480201146 är historisk evidens. D3 återöppnad för REV2 i PR #59. Befintliga verkliga PDF-tester kontrollerar att rutintexterna saknas och att varningar exakt motsvarar intern status, med tidigare pixel-/BOM-/nummergrindar kvar. Lägg till enhetstest för språk och faktisk PDF-draw-path med fake raster för success och båda fallback-statusar. Ny CI och faktisk PDF-granskning krävs innan COMPLETE; E väntar.

## REV2 slutverifiering – COMPLETE 2026-12-10

Verifierad implementation `29ebad9a1e4ce61f4b100e3b206bee47f3162f00`. [CI 48482139732](https://github.com/erland/mcp-lego-renderer/actions/runs/48482139732) success: production 148932207522 och service 148932207043. 41 core-, 13 worker- och 5 release-enhetstester PASS; full integration PASS. Produktionsartefakt 16369759783 (4 885 170 byte) och föregående godkända D3 16369907180 (4 887 556 byte, CI 48480201146) hämtade och CRC-verifierade.

### Faktisk PDF-jämförelse
- Sju PDF-filer/60 A4-sidor: exakt 67 rutintextspans borttagna (18 Alla visade delar är nya, 49 Nya delar: magenta kantmarkering). Ingen rutintext kvar i någon PDF. Samtliga övriga textspans exakt lika i text, position, font, storlek och färg. Rasteriserad jämförelse 108 dpi: ändringar uteslutande inom tidigare rutintexters rektanglar med 2 px rastertolerans på 46 sidor, övriga 14 sidor helt pixelidentiska. Representativa kompakt- och helsidessteg rasteriserade och visuellt granskade; tidigare full visuell D3-granskning gäller utanför borttagna textrader. Inga nya överlapp eller klippta element.
- Samtliga 184 ordnade bildplaceringar exakt lika i dekodade pixeldata, dimension och geometri; alla 67 delrutor och övrig vektorgeometri exakt lika. Samtliga 21 tvåpanelsidor uppmätta med Poppler -bbox: fortsatt 6,46 pt marginal (krav minst 5), rubriker 360 pt isär. 16 duplicerade CLI/dispatcher-sidor pixel- och textidentiska med motsvarande core-sidor. Alla 16 PNG och tre BOM-CSV byteidentiska; 85 render records identiska. Borg och small rapportdata identiska utom PDF-hash/bytes och kall/varm tid.
- Borg 24 sidor, 31 presenterade steg täcker 47 interna expanderade events, 100 fysiska delar/7 BOM-grupper, 28 markerade/3 helt nya/0 fallback; 31 modellbilder pixelverifierade även av CI. Small 9 sidor, 8 presenterade steg, fortsatt 1, 2 (1/2), 2 (2/2), 3..8, 10 interna events, 14 fysiska delar/9 BOM-grupper. Basic 1..5 och repeated 1..6 (5/6 sidor), monteringsreferenser, byggantal, fortsättningsindikering och dellista oförändrade.
- Fallback-varningar: `test_marker_note_only_for_fallback` PASS för sv/en och båda rutin-/undantagsstatusar. `test_pdf_draws_only_exceptional_marker_notes` PASS med faktisk PDF-genereringsväg och fake raster, kontrollerar drawString för båda varningarna och frånvaro av rutintext. De verkliga normala LDView-regressionsmodellerna utlöste ingen fallback; varningarnas faktiska ritväg är testad med kontrollerade statusar, inte med en ny verklig LDView-fallbackfixture. Intern markeringsstatus och renderingsval oförändrade. Ingen ny dependency eller rendereranrop.

### Effekt mot föregående godkända D3
| Mätetal | Borg före | Borg efter | Small före | Small efter |
|---|---:|---:|---:|---:|
| PDF-sidor | 24 | 24 | 9 | 9 |
| PDF-byte | 2392972 | 2391745 | 1062832 | 1062442 |
| Render requests | 104 | 104 | 36 | 36 |
| Unika renderingar | 63 | 63 | 22 | 22 |
| Kall tid (s) | 29.359 | 29.165 | 7.288 | 7.222 |
| Varm tid (s) | 1.431 | 1.393 | 0.512 | 0.504 |

SHA256 verifierad mot faktiska PDF-bytes: borg b41cbebe55587689f6768f278d9c7c82e29d89b697b7b167a621b09a77cc9da6, small 779aa0f4cfbab39ef4e6dc03e79278422848df37461fb6b529839a7b012a25f1. Warm byteidentitet kvar i samma backend. Enskilda CI-tider är inte benchmark. Samma renderarbete/cache, ingen betydande prestandaförändring påvisad. Fysisk utskrift/provbyggnation ej utförd; tidigare begränsningar om kameraskymning/extrem-/nested-fixtures kvar för E.

CHANGE-002D3 REV2 COMPLETE. Avslutscommit endast dokumentation/status. Nästa CHANGE-002E efter ägarmerge PR #59 och senaste gröna checks. Ingen release, deploy, Modal eller merge.
