# CHANGE-002B-REV1 – Verifiera egna kantfärger i LDView

Ägarbeslut 2026-12-09: prova en enda modellbild med originalfärger och avvikande kantlinjer på nya bitar. PR #54, tidigare kandidat 037f8c5113de0832ea610263f4cd54b1acce4cb6 CI 48377213147 PASS. Ändra inte PDF- eller produktionsrenderaren i REV1.

Testet använder den faktiskt byggda produktionsimagen, befintlig LDView-adapter och samma framing, offline. Test-only injektion av betrodda !COLOUR-rader före snapshot; inga meta från uppladdad MPD. Nya fysiska Ref identifieras med multiset; kopiera hela officiella färgdefinitionen (VALUE och material/ALPHA/LUMINANCE/suffix) till ledig temporär kod, ändra enbart EDGE. Magenta är testmarkör för mätbar kontrast, inte beslutad slutlig UX-färg. Explicit ShowHighlightLines=1, BlackHighlights=0 och ConditionalHighlights=1; referens med produktionsdefault samt avstängda kanter. Källor: https://library.ldraw.org/documentation/ldraw-file-format/colour-definition-colour-language-extension och https://trevorsandy.github.io/lpub3d/assets/docs/ldview/Help.html.

Åtta fall: röd, svart, vit, gul, transparent clear, metallic silver, intilliggande nya bitar samt verklig expanderad nested mount från befintlig fixture. Jämför original och alias med oförändrad EDGE pixelvis; jämför ytor utan kanter och kontrollera att markeringsfärg verkligen syns, samt att isolerade par endast ändras i ena halvan. Det senare är en nödvändig kontroll, inte ett bevis för korrekt sida. Visuell review av gamla/nya delar, kontrast, fasta kantfärger och material krävs. Ingen garanti för alla LDraw-delar, fullt synliga kanter eller fullständig yttre silhuett. Avsiktligt negativt resultat är ett legitimt experimentutfall, inte godkänd feasibility; rapporten skiljer CANDIDATE_VISUAL_REVIEW_PENDING och LIMITATION_FOUND_REVIEW_REQUIRED. Faktiska renderings-/testfel stoppar CI.

Evidens: worker/output/edge-colour-rev1/report.json, comparison.png, individuella original/alias/markerade PNG och loggar. Full CI och faktisk visuell review krävs före REV1 COMPLETE. Om resultatet är otillräckligt: avgränsa eller ändra metod innan REV2. Ingen ny dependency, ändring i parser/DB/MCP/manifest, release, deploy eller Modal. DEV-012/IMP-001F/AC-010 kvar.

## Verifierat resultat 2026-12-09 – REV1 COMPLETE (feasibility)
- Exakt verifierad head: `0e9f63a772c6a3ce64329d55ccdd09fc7b3e6bef`. CI [48388943982](https://github.com/erland/mcp-lego-renderer/actions/runs/48388943982) completed success; service 148607076143 och production 148607076185 båda success.
- Faktisk [production artifact 16327181904](https://github.com/erland/mcp-lego-renderer/actions/runs/48388943982/artifacts/16327181904) hämtad. Alla 56 individuella PNG-filers SHA-256 matchar report.json. Alla 8 original/alias RGB-par med kantlinjer är exakt identiska; alla 8 tripletter med kanter avstängda är exakt identiska. Oberoende omräkning av differensens bbox, antal ändrade pixlar och magenta pixlar matchar rapporten. CI rapporterade CANDIDATE_VISUAL_REVIEW_PENDING; nedanstående review av faktiska bilder kompletterar den.

| Fall | Nya fysiska delar | Ändrade RGB-pixlar | Magentapixlar |
|---|---:|---:|---:|
| Röd | 1 | 1120 | 1120 |
| Svart | 1 | 1120 | 1120 |
| Vit | 1 | 1120 | 1120 |
| Gul | 1 | 1120 | 1120 |
| Transparent clear | 1 | 2824 | 1121 |
| Metallic silver | 1 | 1120 | 1120 |
| Intilliggande | 2 | 5389 | 5389 |
| Monterade delmodeller | 6 | 5054 | 5054 |

Visuell review: faktiskt comparison.png visar markering endast på höger bit i samtliga sex separerade par; tidigare vänster bit har normal kant. Vid intilliggande röda bitar syns båda nya bitarnas kanter och knoppar; den äldre vänstra biten behåller normal kant. I fullstor nested-mount-bild markeras tre monterade röda/blå/vita tvådelade grupper, medan centrala tidigare delar behåller sina färger och normala kanter. Transparent ALPHA 128 och METAL bevaras i testdefinitionerna; transparenta kantpixlar påverkar blandningen, inte en garanti om oförändrad rasterisering med kanter på. Linjerna är tunna, vissa inre detaljlinjer markeras också och fasta färgdetaljer/ockluderade kanter kan begränsa resultatet. Ingen universell material-/geometrigaranti. Visuell review PASS för teknisk möjlighet, inte acceptans av framtida PDF-läsbarhet.

Regression av befintlig dubbla-bilders PDF i samma run: 14 sidor, 14 delar, 10 events, 7 guider, 25 unika renders/47 requests, 1159684 bytes; varm PDF byte-identisk. Ingen produktionskod ändrades i REV1. Rekommendation: REV2 integrerar en enda originalfärgad modellbild per steg med temporära färgalias enbart för nya fysiska refs; bevara materialattribut, transform, ROTSTEP, cache/budget, preflight och original/BOM/ikoner. Första lokala steg kan visas normalt. Utvärdera markeringsfärg och kantbredd i faktisk A4-storlek (utan bildmask/ny motor om möjligt), fallback till normal originalbild med tydlig notis när markering inte kan användas. Full PDF-regression och visuell review före B COMPLETE. Ingen produktionsrelease/deploy/Modal; DEV-012/IMP-001F/AC-010 kvar. Detta är dokumentations-/statustillägg, inte ändrad experimentkod.
