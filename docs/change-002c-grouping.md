# CHANGE-002C – Gemensamma instruktioner för identiska delmodeller

Bas: f390aa77accefb5d56380e04cebb24461910924b, mergad PR #55. Ägarens nästa steg enligt plan. Ingen ändring av MPD, parser, Event, manifest, MCP, DB, LDView-stil eller säkerhets-/resursgräns.

## Design
Samla event per original instance path. Följ parserns ettbaserade placeringsordinal (även vanliga delar) till barninstans. Interna likhetsnycklar bottom-up med exakt tuple-likhet: model, step number, ordnade Added inklusive upplösta färger och lokal ikon-Ref, kumulativ lokal geometri inklusive transforms och view, samt direktbarnets internade sekvensidentitet per addition. Ingen ungefärlig jämförelse, ingen hash-only likhet eller namn-only match. Konservativt samma model name krävs. Även samma slutgeometri med annan sekvens/vy/barn blir separat. First occurrence ID är originalinstansens ordinal i eventordning, kan ha luckor. Alla original root-events kvar i ordning. Endast första likvärdiga instansens lokala events renderas. Varje parent-installationsikon har subassembly ID, grupperas även på ID, och visar lokal kvantitet. Varje gemensamt byggsteg anger Build N copies total; per copy, så delikoner avser ett exemplar. Totalantal inkluderar nested instanser, och parent-instruktionerna visar montage per exemplar. Ingen lång lista av instans-ID på sidan; varje original mount täcks av oförändrat root-event eller ekvivalent per-copy-event. Parserns befintliga begränsningar begränsar likhetsarbetet.

## Verifiering
Små fixture: 14 parts/10 original events/9 BOM-grupper kvar; två identiska röda stacks delar sekvens, blå separat. Förväntat 12 sidor (14→12), 8 presenterade events, 5 partiella markeringsförsök och 6 markerade sidor. Borg-100 exakt SHA/100 parts/47 original events/7 BOM-grupper: första röda tornet ID 1 (2 exemplar), första blå ID 2 (2 exemplar); samtliga fyra root-monteringarna refererar 1,2,2,1. Förväntat 34 sidor (50→34), 31 presenterade events med täckning 47, 28 partiella markeringar och 3 all-new, 31 faktiska inbäddade modellbilder jämförs pixel för pixel. Kontroll av alla rubriker, antal per exemplar, referenser, BOM, kamera, warm byte-identitet, budgetar. Befintliga repeated.mpd med olika ärvda färger behåller 8 sidor. Enhetstester för exakta färger, ändrad vy/placering/rotation/addition, nested barnsekvenser och täckning. Samma offline CI, inga nya beroenden eller tillfälliga preview-PNG i ordinarie CI; granska de faktiska PDF-filerna efter godkänd körning. Historisk mätning borg 50 sidor/63 unika renders/150 requests/2414118 bytes; små 14 sidor/22 unika/41 requests/1066322 bytes. Ny mätning pending.

Scope: gruppering endast; sidlayout D, integrerad acceptans E, Studio och övriga livegrindar kvar. Ingen release, driftsättning eller Modal. Status IMPLEMENTED_PENDING_CI_AND_PDF_REVIEW; markera COMPLETE först efter full CI och faktisk visuell review.

## Slutverifiering – COMPLETE 2026-12-09

Verifierad implementation `a186061e10fc4c76d39de9e88329d680699f539a`. [CI 48405172765](https://github.com/erland/mcp-lego-renderer/actions/runs/48405172765) success, production 148665324971 och service 148665324411 success. Faktiska artefakter hämtade: ny 16335032345 (4893349 komprimerade byte), före CLEANUP-kandidat 16334150803 (4899381 byte, CI 48401685908). CRC för båda PASS. Oberoende PyMuPDF-granskning av alla 34+12 A4-sidor: bild- och textrektanglar inom sidan; sidantal, rubriker, antal per exemplar och monteringsreferenser stämmer. Ingen observerad klippning/överlapp. Exakt PDF SHA-256 borg f8c26c15a7de0c2c476fff2c4af3b2aa2e4e643fdfce577a14ecb11824c2d166 och small 2745737176820706c0ee0d5744565b3963b15bf3250167ce71f7b278960e064e, verifierade mot report.json.

### Semantisk verifiering
- Borg: 100 delar/47 originalevents/7 BOM-grupper kvar. 31 visade events representerar 47 originalevents. S.4–11 röd delmodell 1, s.13–20 blå delmodell 2, samtliga 16 lokala steg med Build 2 copies total; per copy. Huvudsteg 3/4/5/6 (s.12/21/22/23) har 1x subassembly 1/2/2/1, respektive kumulativt 22/40/58/76 fysiska delar. Huvudsteg 1–15 kvar i ordning. Inventering s.33–34 totalt 100 delar. 28/28 partiella visade events har magentarespons, 3 all-new, 0 fallback. CI jämför 31 inbäddade modellbilder pixel för pixel.
- Small: 14 delar/10 originalevents/9 BOM-grupper kvar, 8 visade events. S.5–6 delmodell 1 (2 röda), s.7–8 delmodell 3 (1 blå). S.9 monteringssteg 2x subassembly 1 och 1x subassembly 3. Två chunks i huvudsteg 2 kvar. 5 markerade events/6 markerade sidor. Repeated.mpd med olika ärvda färger behåller åtta sidor. Group IDs kan ha luckor (konservativt stabil originalordinal).
- Oberoende jämförelse mot tidigare PDF: borgs 34 kvarvarande sidor motsvarar tidigare s.1–21,30,39–50; smalls 12 motsvarar tidigare s.1–6,9–14. Samtliga bildplaceringars ordning, bbox och extraherade bildhashar identiska på samtliga 46 sidor, alltså oförändrad bildgeometri, kantmarkering och ikoner. Alla 85 render records (22+63 inklusive hash och view) exakt lika, originalhash/BOM oförändrade. Även övriga fem faktiska PDF:ers bildplaceringar/uttagna bildhashar samt alla 16 kvarvarande PNG-filer identiska med CLEANUP-kandidaten. Warm byte-identisk PDF för båda fixtures i samma backend.
- CI 33/33 core- och 13/13 worker-enhetstester PASS. Tre grouping-enhetstester: ärvd färg, olika vy/placering/rotation/addition, exakt rekursiv gruppering med rätt totalkvantitet, barnreferenser och eventtäckning; ändrad child view förhindrar även sammanslagning av föräldrar. Separat verklig nested LDView-PDF-fixture utöver dessa enhetstester har inte körts; bör inkluderas i E om det behövs. Fulla befintliga material-, budget-, transfer-, dispatch-, Compose- och servicegrindar PASS. Ingen ny preview-rasterisering i CI.
 
### Faktisk effekt (före: CI 48401685908, efter: 48405172765)

| Mätetal | Borg före | Borg efter | Small före | Small efter |
|---|---:|---:|---:|---:|
| PDF-sidor | 50 | 34 | 14 | 12 |
| PDF-byte | 2414118 | 2398396 | 1066322 | 1064354 |
| Render requests | 150 | 104 | 41 | 36 |
| Unika renderingar | 63 | 63 | 22 | 22 |
| Kall tid (s) | 27.772 | 28.607 | 6.911 | 7.079 |
| Varm tid (s) | 1.662 | 1.384 | 0.503 | 0.506 |

Borg −32% sidor, −30.7% renderanrop, −0.65% PDF-byte; small −14.3% sidor, −12.2% renderanrop, −0.18% PDF-byte. PDF och LDView-cache återanvände redan identiska bilder före C; unika renderingar oförändrade. Ingen påvisad kall renderingsvinst; enstaka CI-tider varierar. Borg varm tid −16.7%, inte statistisk garanti. Production-verifieringssteget 228→198 s (scriptets avrundade mätning), total produktionsartefakt ~4.9 MB oförändrad. Ingen ny budgetgrind.

### Kvarstående layout/sikt
Build N copies total; per copy är läsbart men diskret; större 2x-markering rekommenderas i D. Subassembly IDs kan ha luckor och refererar till rubriker, inte sidnummer. Tidigare kameraskymning kvar, särskilt nya s.27 (tidigare s.43); ingen fysisk byggbarhets- eller full siktgaranti. D får fokusera på kompakt layout och tydligare kvantitet utan att ändra C:s semantik. E integrerad acceptans och tidigare livegrindar kvar.

CHANGE-002C COMPLETE. Avslutscommit endast dokumentation/status. Nästa D efter ägarmerge av PR #56 och gröna senaste checks. Ingen release, deploy, Modal eller merge.
