# CHANGE-002A – PDF-baslinje och internt presentationskontrakt

## Syfte och avgränsning

PR #52 mergad, baseline main `ba6b2ff7a3dbd56406acd2579983aa1c585c68d7`. Utgå från nuvarande renderer/adapters.py och renderer/core.py, FR-004/005 och CHANGE-002-planen. A förändrar ingen produktionskod, MCP, databas, manifest, original-MPD, Event eller renderings-/kostnadsbudget. Ingen release, deployment eller Modal. Använd en syntetisk offentlig testfixture, inte användarens privata modell. Inga nya paket eller workflows. Ett extra litet verkligt karakteriseringsprov i befintliga production-jobbet, med samma verifierade LDView/ReportLab-image. Inte en ny generell prestanda- eller storleksgrind; ersätt baslinjens sidlayoutförväntningar med funktionella mål när B–D ändrar layouten.

## Förväntad baslinje (inte uppmätt ännu)

Fixture `tests/core/instruction-presentation.mpd`: 14 fysiska delar, 10 expanderade events, 9 BOM-grupper. Fyra root-events: 3, 7, 13, 14 kumulativa delar; tre instanser av stack.ldr med två steg per instans (två röda, en blå med roterad placering, vit explicit del på varje). Root step 2 innehåller fyra olika delgrupper, därför två sidor i dagens layout. Root step 4 placerar grå del bakom tidigare grå vägg, avsedd för visuell occlusion-review; graden av skymning ska inte antas före faktisk bild. ROTSTEP ABS och END i stack. LDraw-fixturen är inte bevis på fysisk byggbarhet.

Nuvarande layout: omslag 1 + 10 events + 1 extra chunk + 2 inventeringssidor = 14 A4-sidor. Förväntat BOM 1 blå 3003, 1 blå 3020, 1 grön 3004, 2 röda 3003, 3 grå 3001, 1 grå 3003, 1 gul 3003, 3 vita 3004, 1 vit 3020. Ingen dubbelräkning av monterad delmodell. Testet jämför mot oberoende explicita värden för eventidentitet, delgrupper, text/antal och bildplaceringar per sida. Mått: faktiskt antal render-anrop, unika LDView-renders, cacheträffar, kall/varm tid, PDF-bytes/sidor/hash, verklig PNG och alla PDF-sidbilder. Varm = samma backend/cache, inte oberoende ombyggnad eller kall körning på annan maskin. Max-page/max-image negativa prov utan publicerad partiell PDF, befintliga resursgränser oförändrade. Mätt tid/bytes är observationsvärden, aldrig nya blockerande gränser.

## Internt presentationskontrakt för B–D

Utgå från oförändrad Validated.events (depth-first child före parent), Validated.parts och Validated.bom. En step-panel refererar exakt eventindex (1-baserat globalt), modellnamn, full instance-path och lokalt event.number. Panelen äger ingen fysisk geometri eller ny ordning. Presentationens bild-/textgrupper är härledda från Event.added (namn, resolved färg, lokal ikon-geometri, kvantitet). Event.cumulative och Event.view är auktoritativa för byggvyn i respektive modellinstans koordinatsystem. För nytt fysiskt delmängd i B: multiset-differens mellan aktuell cumulative och föregående event för samma fulla instance-path, aldrig föregående globala event. Ref-nyckel inkluderar part, resolved färg, position och hela rotationsmatrisen; multiplicitet bevaras. Första event använder tom föregående mängd. Om subtraction inte är en ren addition, avvisa kandidat eller behåll ursprunglig vy; hitta inte på en placering. Added.parts är ikon i lokala referenskoordinater, inte nödvändigtvis monterad plats. Vid parent-event ingår hela monterade barnets fysiska placeringar i differensen.

B: bevara uttrycklig ROTSTEP som första val; om en alternativ vy behövs, definiera begränsad deterministisk kandidatlista och använd endast vid faktiskt tydligare geometri. Kontrast/kontur eller separat vy får inte förfalska färger, mått eller byggriktning. Samma kamera för jämförda bilder; kontrollera att LDView zoom-to-fit inte gör en pixelöverlagring opålitlig. Behåll riktiga delbilder och ursprunglig vy om metod inte kan verifieras. Inga extra tjänster, ingen pixelmaskgissning, ingen obegränsad omrendering. Befintliga LDView-budgets (max 500 faktiska renders, 300 s deadline, 192 MiB cache, 16 MiB per PNG, PDF max 400 sidor) och CLI-outputbudget kvar.

C: endast presentation får slå samman lokalt ekvivalenta sekvenser med exakt geometrisk, färg- och vyidentitet, inklusive nested barn. Presentationens grupp refererar alla täckta original-eventindex och varje instance-path, multiplicitet visas explicit och varje parent-installation finns kvar. Samma namn räcker inte. En roterad parent-placement kan ha identisk lokal child-sekvens, men parent-eventens monterade placering och rotation får aldrig förenklas bort. För denna fixture är två röda lokala stack-sekvenser kandidater för 2×, blå separat. Gruppering får inte flytta barnets första konstruktion efter en installation eller kräva oklar förmontering; fall back till upprepade sekvenser.

D: page plan är ordnad lista av paneler med sid-/chunkreferens. En panel kan täcka flera presentationsrader men eventidentitet, fullständigt namn, kvantitet och kumulativ vy måste vara läsliga. Flera paneler på en sida endast när innehållet ryms. PDF:s inventory härleds exakt från hela modellens BOM, inte antalet visade paneler. Ingen extern metadata eller rå MPD-meta i rendering. Ingen ändring av modell.json, manifest eller expanderat stegantal.

## Done i A

Verklig Linux-run godkänd, faktisk PDF/PNG och rapport hämtade/granskade (alla sidbilder, särskilt delgruppspaginering och skymd placering), verifierad BOM, eventidentitet, cache och negativa budgetprov. Dokumentera mätvärden och kända layoutbegränsningar; först därefter COMPLETE. B förblir PENDING. Visuell review får inte påstå fysisk byggbarhet eller Studio-paritet. Ingen ny säkerhets-/storleksgrind i release.

## Slutverifiering – 2026-12-09

**CHANGE-002A COMPLETE (baslinje och presentationskontrakt, inte förbättrad layout).** Main efter PR #52: ba6b2ff7a3dbd56406acd2579983aa1c585c68d7, CI 48367215997 PASS. PR #53 implementation cfcf103d71ba9b861586813fb41869ce767bccfb, testad merge f6fb5515f4761e6ce770a0357680b79055281160, identiskt Git-träd 716c558e5d240cadfe1ccb9d61d038742f552a82. [CI 48368293805](https://github.com/erland/mcp-lego-renderer/actions/runs/48368293805) completed/success, production 148533191809 och service 148533192541 success, samtliga steg PASS. Befintliga 13 worker-, 25 core-, 5 scanner- och 7 controller-enhetstester samt verkliga produktionstester och registryfria releaseprov passerade. Ingen produktionskod ändrad.

### Faktisk artefaktevidens

Production ZIP 16317520054, 6 288 240 byte, SHA-256 08382b3d57932d9b3483401632cba295712a02a84b4ecbc058a50d3d0bf372b5 verifierad lokalt mot GitHub metadata och logg. Filen instruction-presentation/instructions.pdf är hämtad oförändrad från ZIP; 925757 byte, SHA-256 f0ebb2dedaf07e49b40dbd5e343c02d34d2c9352700d62664dc0f9f63ae19fb4 verifierad lokalt mot report.json och CI-logg. Source SHA-256 52c94aea08d18b307b18b4b96cd85d63a02e15ef00e6b2f73a6647ad37ec1f47 enligt verifierad CI. Alla 17 PNG-hashar verifierade lokalt mot rapport. PDF:s 14 A4-sidor och respektive bildplacering kontrollerade med PyMuPDF utöver CI:s Poppler-kontroller. Faktisk warm.pdf är byteidentisk med instructions.pdf. Inga nya filer eller binära testartefakter behöver checkas in i repo.

| Mått | Uppmätt |
|---|---:|
| Fysiska delar / events / BOM-grupper | 14 / 10 / 9 |
| A4-sidor | 14 |
| PDF bytes | 925757 |
| Kalla render requests / unika LDView / cache hits | 35 / 17 / 18 |
| Kall tid | 5.166 s |
| Cache bytes | 645779 |
| Varma requests / nya renders / hits | 35 / 0 / 35 |
| Varm tid | 0.353 s |

Eventidentitet och kumulativa antal, nya fysiska delar per event [3,4,1,1,1,1,1,1,6,1], förväntad BOM och bildplaceringar per sida [1,3,4,2,2,2,2,2,2,2,3,2,6,3] PASS. Budgettest max_pages=1/max_images=0 korrekt RESOURCE_LIMIT utan partiell PDF. Tid/bytes är observationsvärden; varm körning använder samma cache, inte oberoende kall reproducerbarhetskontroll.

### Visuell review av samtliga 14 faktiska PDF-sidor

PDF renderad lokalt till sidbilder och granskad i fyra kontaktkartor. PASS för avsedd karakterisering, inte kvalitetsgodkännande av slutprodukten. S1 tydlig helmodell och mycket tom yta; S2 korrekta delbilder och antal; S3–4 fyra delgrupper uppdelade med samma kumulativa byggbild på båda sidor, effektiviseringspotential; S5–8 två visuellt identiska röda/ vita delmodellsekvenser; S9–10 motsvarande blå/vit sekvens, korrekt färgarv, ska inte grupperas med röda; S11 två röda och en blå stack-ikon korrekt, faktisk monterad rotation behöver tydliggöras, ingen markering av exakt nytillkommen placering; S12 ny grå 3001.dat är delvis synlig framför den grå väggen i projektionen men smälter samman med tidigare grå delar, svårt att se exakt placering utan jämförelse med S11. Ingen garanti om att en annan kameravinkel löser det. S13–14 alla nio inventeringsgrupper med korrekta kvantiteter/färger och stor tom yta på sista sidan. Inga uppenbara avklippta bilder eller textöverlappningar vid granskning. Små delnamn, förändrad zoom mellan steg, stora marginaler och redundant bildyta är förbättringsmöjligheter. Fixture har separata delar och är inte validerad för mekanisk byggbarhet eller Studio-import.

Prioritet B: tydliggör exakt tillkommande placerade Ref via instance-baserad multiset-differens, särskilt grått på grått och parent-installation. Bevara ROTSTEP och befintliga budgetar. C kan gruppera de två identiska röda sekvenserna (två färre sidor i just dagens layout), men blå separat. D kompakterar chunks och inventory. Ingen förändring av modell, färger, BOM, expanderad ordning eller parser. Ingen Modal, release, driftsättning eller ny sårbarhetsskanning; DEV-012/IMP-001F/AC-010 kvar. A uppfyller sina done-kriterier; B PENDING. Efterföljande completion-commit ändrar endast dokumentation/status.
