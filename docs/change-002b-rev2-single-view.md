# CHANGE-002B-REV2 – En modellbild per steg

Ägarbeslut: ersätt dubbelbilden med en enda större originalfärgad modellbild. REV1 PASS på 0e9f63a, CI 48388943982. REV2 återanvänder verifierad !COLOUR-aliasmetod; endast betrodd installerad LDConfig, exakt multiset av fysiska Ref per instans, bevara VALUE/materialsuffix och geometri/ROTSTEP. Ingen input-meta, ändring av parser, manifest, MCP, DB eller original. Ingen ny dependency. Magenta är kandidat eftersom REV1 bekräftade färgen; EdgeThickness=2 är måttlig kandidat (LDView dokumenterar 0–5, https://trevorsandy.github.io/lpub3d/assets/docs/ldview/Help.html). Bredden påverkar alla kantlinjer i markerad rendering, inte endast nya delar. Jämför faktisk magenta 0/2, gul 2, turkos 2 separat från produktionsmätning; välj slutlig läsbar stil efter faktisk PDF-review.

Obligatoriska originalbilder, omslag, ikon/inventory först; en extra markerad rendering per partiellt event, samma kamera, cache inkluderar exakt snapshot och tjocklek. Vid RENDER_FAILED eller ingen ny exakt markeringspixel används originalbild och explicit text; RESOURCE_LIMIT stoppar frivilligt arbete. Färgmarkörkontroll är inte geometrimask eller garanti för all synlighet (fasta färgdetaljer, transparens, ocklusion och sammanfallande färger kan påverka). Första lokala steg normal bild. En modellbild på varje step/chunk-sida, ikon/BOM/layout övrigt bevarat. Inga nya resursgränser, ingen release/deploy/Modal. Originalrenderingar behålls internt för robust fallback, inte visas samtidigt. Ingen garanti att renderantal återgår till A-baslinjen.

Tester: exakt multiset/rotation/monterad delmodell, material och kodkollision, en frivillig rendering och fallback/budget, verklig fixture 14 delar/10 events/14 A4-sidor, 7 markerade stegsidor, exakt en modellbild per sida plus delikoner; 6 partiella events med observerad markeringsrespons, oförändrat BOM och identisk varm PDF. Stiljämförelse separat med faktisk produktion LDView, fyra PNG och kontaktkarta. Befintligt REV1-experiment kvar. Full CI och faktiskt PDF/PNG visuellt granskade före COMPLETE. Ingen produktionsrelease eller Modal; DEV-012/IMP-001F/AC-010 kvar.

## Verifierat resultat – REV2 COMPLETE (2026-12-09)
Exakt verifierad implementation: `a38c502f903c7c1bcd39a4428bbdd3c8dec821aa`. [CI 48391209433](https://github.com/erland/mcp-lego-renderer/actions/runs/48391209433) completed success; production 148615462877 och service 148615463714 båda success. [Production artifact 16328128093](https://github.com/erland/mcp-lego-renderer/actions/runs/48391209433/artifacts/16328128093) hämtad. SHA-256 verifierad för instructions.pdf och byte-identisk warm.pdf (6a0e40717c4e177aab52dd7c5607c3c1a99c9dd35fa50e82261a984788a6b860), 22/22 produktionsrenderings-PNG och 4/4 stil-PNG mot report.json. Oberoende PyMuPDF-rendering och granskning av alla 14 sidor: A4, samtliga bildrektanglar inom sidan, bildplaceringsantal [1,3,4,2,2,2,2,2,2,2,3,2,6,3] exakt enligt rapport. Omslag och två inventory-sidor, 11 stegsidor för 10 events, varav 7 markerade stegsidor (6 partiella events), 4 all-new-sidor. Två chunk-sidor för huvudsteg 2 återanvänder samma markerade bild; ingen ny chunk-/grupperingslogik. CI verifierar oförändrad 14-delars BOM, 9 grupper, originalhash, transforms/ROTSTEP, fysisk tillkomst per event, budget/atomicity och varm determinism. REV1 åtta fall PASS igen.

### Visuell review och vald stil
Alla sidor visar korrekt en modellbild per stegsida utöver delikonerna. Ingen observerad klippning eller överlapp. Sid 3/4: gul/grön/vit/grå nya delar synliga; samma event markerat på båda chunks. Sid 6/8/10: vit ny del tydligt markerad på röd/blå delmodell. Sid 11: sex nytillkomna delar i tre expanderade delmodeller, tydlig magenta, tidigare delar originalfärg. Sid 12: grå 2x4-bit tydligt markerad mot tidigare grå bitar. Sid 1/2/5/7/9 normal originalbild, inventory 13/14 läsbar. Jämförelse med tidigare dubbelbilds-PDF från CI 48388943982: faktiska bildrektanglar på s. 3/6/11/12 246.6 x 197.3 pt per tidigare bild mot 478.6 x 382.9 pt nu, ca 1.94x linjär storlek. Stort tomrum på enklare steg och 11 sidor för 10 events är kvar till C/D; kompakt layout inte scope REV2.

| Markör | EdgeThickness | Faktiska nya exakta markeringspixlar |
|---|---:|---:|
| #FF00FF | 0 | 1577 |
| #FF00FF | 2 | 3017 |
| #FFD700 | 2 | 3017 |
| #00C8E8 | 2 | 3017 |

Alla fyra stilbilder visuellt jämförda och exakta markeringspixelantal oberoende räknade. 91.3% fler magentapixlar för 2 jämfört med 0. Magenta 2 behålls: tydligt på grå testbit och visuellt avskilt från de gula/gröna/blå/röda/vita delarna; gul svagare nära gul del och turkos ett möjligt alternativ. Samma pixelantal för de tre färgerna är inte likvärdig perceptuell kontrast. Bredden förstärker också tidigare delars vanliga kanter; acceptabelt i denna fixture. Ingen garanti för alla färger, fasta kantdetaljer, transparens/ocklusion, verklig utskrift eller stora modeller. Markeringsrespons per partiellt event [13485,4637,4637,4637,9846,3017]. Ingen fallback i fixturen. Behåll explicit fallback och inga nya visuella algoritmer.

### Mätning (faktiska CI-körningar; stil-/REV1-experiment exkluderade)
| Mätetal | A normal | B dubbelbild (48388943982) | REV2 (48391209433) |
|---|---:|---:|---:|
| Sidor | 14 | 14 | 14 |
| Unika renderingar | 17 | 25 | 22 |
| Renderingsanrop | 35 | 47 | 41 |
| Kall tid s | 5.166 | 7.978 | 7.225 |
| Varm tid s | 0.353 | 0.547 | 0.518 |
| PDF bytes | 925757 | 1159684 | 1066322 |

REV2 vs tidigare dubbelbild: 12% färre unika renderingar, 12.8% färre anrop, 9.4% lägre observerad kall tid, 5.3% lägre varm tid, 8.1% mindre PDF. Enstaka CI-observationer, inte statistisk benchmark. Internt original för robust fallback bevaras; ej A:s renderantal. Kall cache 876492 bytes, varm 41 cacheträffar och 0 nya renders, identisk PDF. Inga nya beroenden eller ändrade resursgränser. REV2 godkänd inom avgränsad offlinefixture; B fortsatt IN_PROGRESS till REV3. Nästa: slutlig regression/reconciliation för B, inklusive praktisk läsbarhet/markeringsbegränsning på mer representativa modeller om befintliga offlinefixtures tillåter det, och status/kontrakt. Ingen release, deploy, Modal eller merge; DEV-012/IMP-001F/AC-010 kvar. Detta är dokumentations-/statuscommit, produktionskod oförändrad.

REV3 adds larger exact borg-100 regression (no new renderer logic), retaining chosen magenta/EdgeThickness=2. See [REV3](change-002b-rev3-regression.md). REV2 evidence remains bound to a38c502.
