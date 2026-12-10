# CHANGE-002D2 – Svenska bygginstruktioner och inramade delrutor

Bas 63cb67323d4df5457602013fb809ece453bc5e47, mergad PR #57. Ägarbeslut före E. Endast PDF-presentation. Ingen ny dependency, externa datakällor, rå MPD-meta, ny MCP-/CLI-/manifestparameter, renderingsanrop eller release/deploy/Modal.

## Beslut
- Tunn blågrå rundad vektorram kring hela delrutan (kompakt vänster och helsida med 1–3 delgrupper), vit bakgrund så att befintliga vita PNG-bakgrunder inte bildar störande plattor. Samma bilder, bildplaceringar och sidplan som D. Text 9 pt med radbrytning inom befintliga ytor. Högst tre färgrader och komplett delidentifierare; vid exceptionellt långt färgnamn kod-fallback för att inte klippa. D:s konservativa parvillkor oförändrade.
- Lokal stegnumrering bibehålls, kontext i 13 pt, Steg N i 22/25 pt och totalt byggantal 25 pt. Förklaringen per exemplar kvar. Inga nya eller omnumrerade events.
- Intern enkel sv/en-katalog i pdf_text.py, svenska som standard. Engelska kan användas av Python-adaptern internt; ingen användarinställning, API-, CLI- eller env-ändring. Titel, omslag, huvudmodell/delmodell, rubriker, antal, dellista och samtliga markeringsfallbacks översatta. Varumärken/tekniska motorbenämningar kvar.
- Färgnamn från redan installerad betrodd LDConfig.ldr; ägarens reviderade beslut: officiella engelska namn direkt, oavsett PDF-språk, understreck ersätts med mellanslag. Ingen översättningstabell. Kod om namn saknas eller inte ryms i den fasta ytan. Kod i parentes när namn visas för entydig identitet. Renderad färg, material och BOM/CSV-koder oförändrade.
- Delidentifierare visar t.ex. Del 3010, Del 3001a, Del u1234p01; endast slutlig .dat tas bort, inga gissningar om LEGO Design ID/Element ID. Delmodell 1 etc. för monteringsikon, inget internt modellfilnamn. Ursprungliga Ref, namn, data och source hash oförändrade.

## Acceptans
Faktiska befintliga Linux/CI PDF-regressioner med oberoende svenska etiketter: rubrik, lokal stegordning, byggantal, färgnamn med kod, suffixbevarad delidentifierare, monteringsreferens, fysiska antal och dellista. 24 borg/9 small/5 basic/6 repeated sidor förväntat oförändrade. Borg 31 presenterade events täcker 47 originalevents, 100 fysiska delar, 31 inbäddade modellbilder pixelverifieras; 28 markeringar, ingen fallback i känd fixture. Samma 104/63 borg och 36/22 small requests/unique förväntat. Warm byte-identitet, budgetar och säkerhetsgrindar kvar. Enhetstest betrodd palette, sv/en, okänd färg, engelskt namn, .dat/variantsuffix, monteringsreferens och maxnamn/textradgränser. Granska verkliga PDF-sidor och jämför bildordning, pixelhashar och placeringar mot D; kontrollera ramar, svenska tecken, rubriker/byggantal och text/bildgränser. Inga tillfälliga preview-artefakter i ordinarie CI. Status IMPLEMENTED_PENDING_CI_AND_PDF_REVIEW. E separat efter godkänd D2 och merge; tidigare livegrindar kvar.

## Ägarrevidering och CI-reparation
Ägaren föredrar vedertagna engelska färgnamn i den i övrigt svenska instruktionen. Första CI 48458016922 på 1eef704: service PASS, production FAIL i faktisk small-PDF-regression eftersom officiell LDConfig använder Light_Grey (7) men den borttagna översättningstabellen utgick från Light_Gray. Direkt visning av betrodda officiella namn utan egen översättning eliminerar detta fel; oberoende oracle kontrollerar Light Grey och Dark Bluish Grey samt övriga fixture-färger med respektive kod. Samma layout och renderingskontrakt. Ny full CI och faktisk PDF-granskning krävs innan COMPLETE.

## Slutverifiering – COMPLETE 2026-12-10

Verifierad implementation `99614f753f872415e8f236e990f98f2055aab033`. [CI 48458741410](https://github.com/erland/mcp-lego-renderer/actions/runs/48458741410) success: production 148853432152 och service 148853432755. Faktiska artefakter hämtade: ny 16360757442 (4 891 058 komprimerade byte), föregående gröna main 16360410135 (4 884 208 byte, CI 48456213396). CRC PASS båda ZIP. Oberoende PyMuPDF-verifiering av samtliga sju PDF-filer och 60 sidor: alla 184 inbäddade bildplaceringars ordning, dimensioner, placering och dekodade pixeldata identiska före/efter. Samtliga 16 kvarvarande PNG-filer byte-identiska; samtliga 85 borg/small-render records identiska. Borg och small rapporternas enda förändringar är PDF-hash/bytes och kall/varm tid. PDF-hash verifierad mot report.json: borg 42c99dc9dc85227acc2bf441bee9a6925e8d70cfc79491a915450e3025ca988a, small e6ed6cd9179600a33f423a3f6bc77e8ce2384f54d583af31286693180eba865f.

### Layout och semantik
- Faktiskt rasteriserade och visuellt granskade 44 distinkta sidor (24 borg + 9 small + 5 basic + 6 repeated). Övriga 16 CLI/dispatcher-sidor jämförda vid 108 dpi med motsvarande core-PDF: exakt samma RGB-sidpixlar och text. Alla 60 sidors text/bildgränser inom sida och samtliga 67 inramade paneler motsvarar ett steg/chunk. Varje ram innehåller 1–3 delikoner; inga textrektanglar korsar ramen. PyMuPDF:s fulla fontmetrikboxar för 9 pt på 10 pt radavstånd överlappar 97 gånger (ascender/descender, ej glyphkollision); med fontstorleksbaserade textboxar noll text/text-överlapp. Ingen text/bild-överlapp, observerad klippning, trasig svensk glyf eller visuellt överlapp. 9 pt etiketter är läsbara men mindre än D:s tidigare fetstilta kvantiteter. Fast ramhöjd reserverar utrymme för långa namn och lämnar ibland luft. Mindre språklig detalj: singular kan stå som '1 delar hittills'; inte en semantisk eller läsbarhetsblockerare.
- Borg: 24 sidor, 31 presenterade events täcker oförändrade 47 originalevents och 100 fysiska delar. 9 tvåpanelsidor, 13 hela stegsidor, omslag och en dellista. S.3 visar lokala Steg 1 och 2, 2x och per-exemplartext, White (15)/Red (4), Del 3031/3003. Huvudsteg 3–6 s.7/12/13/14 refererar delmodell 1/2/2/1. S.24 har 7 BOM-grupper med korrekt 100 delar. 28 markerade events/3 all-new/0 fallback; 31 modellbilder pixelverifierade även av CI. Inga nya rendereranrop eller färg-/geometriändringar.
- Small: 9 sidor, 8 presenterade events täcker 10 originalevents; 14 fysiska delar, 9 BOM-grupper; s.3–4 behåller chunks i huvudsteg 2; s.7 2x Delmodell 1 och 1x Delmodell 3. Officiella engelska palettnamn Blue, Green, Red, Light Grey, Yellow, White och Dark Bluish Grey med exakta LDraw-koder, ingen .dat/.ldr/.mpd i de faktiska PDF-texterna. Färgarv, ROTSTEP, lokal stegordning och markeringsrespons kvar.
- CI 39/39 core-enhetstester och 13/13 worker-enhetstester PASS. Nya tester bevarar variantsuffix, sv/en-katalog, officiell palette, kodfallback, monteringsreferenser och maxnamnsrader. Extremt långa namn har verifierats via enhetstester, inte separat verklig LDView-PDF-fixture; deep nested och maximal layoutstress kvar för E. Inga nya preview-artefakter i ordinarie CI; samtliga befintliga material-, resurs-, transfer-, dispatch-, Compose- och servicegrindar PASS. Samma backend warm byte-identisk PDF för båda fixtures.

### Faktisk effekt (före main 48456213396, efter 48458741410)
| Mätetal | Borg före | Borg efter | Small före | Small efter |
|---|---:|---:|---:|---:|
| PDF-sidor | 24 | 24 | 9 | 9 |
| PDF-byte | 2390692 | 2394652 | 1062091 | 1063325 |
| Render requests | 104 | 104 | 36 | 36 |
| Unika renderingar | 63 | 63 | 22 | 22 |
| Kall tid (s) | 45.101 | 45.247 | 11.018 | 10.898 |
| Varm tid (s) | 2.325 | 2.358 | 0.867 | 0.865 |

Borg +3960 byte (+0.166%), small +1234 byte (+0.116%). Produktionens komprimerade artefakt +6850 byte (+0.14%). Basic och repeated kvar 5/6 sidor. Ingen relevant förändring av renderingsarbetet påvisad; enskilda CI-tider är inte benchmark. Tidigare kameraskymning kvar och fysisk utskrift/byggbarhet inte verifierade.

CHANGE-002D2 COMPLETE. Avslutscommit endast dokumentation/status. Nästa CHANGE-002E efter ägarmerge av PR #58 och gröna senaste checks. Ingen release, deploy, Modal eller merge.

## REV2 – förenklade etiketter och stegrubriker (ägarbeslut före merge)
Ägaren vill ha t.ex. `1x 3001 Light Grey`, inte två tekniska rader. Kvantitet i fetstil, delidentifierare oförändrad utom .dat, färgnamn direkt från betrodd LDConfig; kod visas endast om namn saknas, är för långt eller delas av flera färgkoder. Samma i dellistan. Delmodellmontering `2x Delmodell 1`. Hela tidigare underrubriken på stegsidan tas bort; stor 2x-indikering kvar, kvantiteter per exemplar. Om ett steg har flera chunks visas `(1/2)` etc. i stegrubriken. Ramen omsluter oförändrad ikonarea och faktiskt antal etikettrader med marginal; inga bildplaceringar eller sidplan ändras. Normal etikett en rad, långa etiketter radbryts med bevarad identifierare och mätt bredd inklusive fet kvantitet. Ingen ny dependency, renderingsanrop eller kontraktsändring.

Tidigare godkänd revision 99614f7/CI 48458741410 samt avslutscommit 90051a6/CI 48460453464 är historisk evidens. D2 återöppnad IN_PROGRESS i samma PR #58. Uppdaterad oberoende PDF-oracle kontrollerar kompletta del-/färg-/kvantitetstupler, monteringsreferenser och exakt stegrubrik inkl. stor 2x och fortsättning endast när nödvändigt; inga gamla underrubriker eller .dat/färgkod på kända fixture-färger. Befintliga originalevent, BOM, markerings-, renderingsbudget- och pixelkontroller kvar. Ny full CI och faktisk PDF-granskning innan COMPLETE; E väntar.

## REV2 slutverifiering – COMPLETE 2026-12-10

Verifierad implementation `e9e2dbe38fa448540db3b1a7954bbb440ccb872b`. [CI 48463126280](https://github.com/erland/mcp-lego-renderer/actions/runs/48463126280) success: production 148868253084 och service 148868252830. Faktiska artefakter hämtade: REV2 16361797613 (4 888 708 komprimerade byte), tidigare D2 16360757442 (4 891 058 byte, CI 48458741410). CRC PASS båda ZIP. Oberoende PyMuPDF-verifiering av samtliga sju PDF-filer/60 A4-sidor: alla 184 inbäddade bildplaceringars ordning, dimensioner, placering och dekodade pixeldata identiska före/efter. Samtliga 16 kvarvarande PNG-filer byte-identiska; samtliga 85 borg/small-render records identiska. Borg och small rapporternas enda förändringar PDF-hash/bytes och kall/varm tid. PDF-hash verifierad mot report.json: borg 09ac8e7a4a68a4730b433335c15e312079d95615fed47a81bff1a58116c7ce45, small c0ee01c145776eb3f31212f3093c03cd6bd6edc285f8e054cfdd417075ced2ca.

### Faktisk layout och semantik
- Faktiskt rasteriserade och visuellt granskade alla 44 distinkta sidor (24 borg + 9 small + 5 basic + 6 repeated). Övriga 16 CLI/dispatcher-sidor pixel- och textidentiska med motsvarande core-sidor vid 108 dpi. Ingen observerad klippning, trasig svensk glyf, felaktig ordning eller överlapp. Text- och bildrektanglar inom sidan; inga text/bild-överlapp.
- Alla 67 ramar uppmätta: 42 kompakta 197→117 pt (−40.6%), 25 fulla 248→151 pt (−39.1%), bredder oförändrade (152 pt respektive 162/336/510 pt). Ramarna innehåller respektive 1–3 delikoner och samtliga tillhörande textrektanglar; ingen ram korsar någon bild eller text. 110 delkvantiteter i delrutor och dellistor verifierade som Helvetica-Bold 9 pt. Samtliga verkliga fixture-etiketter ryms på en rad; längre etiketter radbryts och ramen växer med etikettraderna. Bilderna kvar på exakt samma position och storlek; kvarvarande luft mellan helsidesdelruta och modellbild är avsiktlig för att inte ändra D:s bildlayout.
- Faktisk borg s.3: Delmodell 1 - Steg 1 och 2 med separat 2x, 1x 3031 White och 4x 3003 Red, oförändrad magenta markering. S.7/12/13/14 monterar delmodell 1/2/2/1 i samma huvudstegsordning, s.24 fysisk dellista 100 delar/7 grupper. 31 presenterade events täcker 47 originalevents, 28 markerade/3 all-new/0 fallback. Alla 31 modellbilder pixelverifierade även av CI.
- Small s.3–4: Huvudmodell - Steg 2 (1/2) respektive (2/2), övriga rubriker utan fortsättningsindikering. S.7 monterar 2x Delmodell 1 och 1x Delmodell 3; dellista 14 delar/9 grupper på s.9. Befintliga event-, färgarvs-, ROTSTEP-, BOM- och markeringskontroller PASS. Faktiska PDF:er saknar gamla underrubriker (Nya delar |, delar hittills, Bygg N exemplar totalt, per exemplar) och filändelser; engelska officiella färgnamn utan onödiga koder. Kodfallback/tvetydiga färgnamn och bevarade variantsuffix verifierade med enhetstest, ej separat faktisk extremfixture.
- CI 39/39 core-enhetstester, 13/13 worker-enhetstester, 5/5 release-tester PASS; service och full integration PASS. Samma backend warm byte-identisk PDF. Inga nya beroenden, rendereranrop eller tillfälliga preview-artefakter i ordinarie CI. Mycket långa identifierare, maximal inventory och djup nested real fixture kvar för E; fysisk utskrift och garanti om sikt för alla delar ej verifierade.

### Faktisk effekt (före D2 48458741410, efter REV2 48463126280)
| Mätetal | Borg före | Borg efter | Small före | Small efter |
|---|---:|---:|---:|---:|
| PDF-sidor | 24 | 24 | 9 | 9 |
| PDF-byte | 2394652 | 2393528 | 1063325 | 1063030 |
| Render requests | 104 | 104 | 36 | 36 |
| Unika renderingar | 63 | 63 | 22 | 22 |
| Kall tid (s) | 45.247 | 28.863 | 10.898 | 7.075 |
| Varm tid (s) | 2.358 | 1.329 | 0.865 | 0.468 |

Observerade enskilda CI-tider varierar, renderingsarbete och cacheinnehåll oförändrat; ingen säker hastighetsvinst kan tillskrivas text- och ramändringen. Borg −1124 byte (−0.047%), small −295 byte (−0.028%), produktionens komprimerade artefakt −2350 byte. Basic/repeated kvar 5/6 sidor. Production-verifieringssteget 309→223 s, enskilda körningar, ej benchmark.

CHANGE-002D2 REV2 COMPLETE. Avslutscommit endast dokumentation/status. Nästa CHANGE-002E efter ägarmerge PR #58 och gröna senaste checks. Ingen release, deploy, Modal eller merge.
