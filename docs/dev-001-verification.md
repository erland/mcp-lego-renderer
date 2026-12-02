# DEV-001 verifiering

Status: PASS för avgränsad Linux-rendering PoC. Ingen Modal-körning.
- Verifierad PR-head: `55ae8bfbabf1e614f5b7e909e995a9ef524402ef`
- Testad merge-revision: `5c9f1e4d5a1d320772765321514a5db53fd488c0` (samma Git-tree som head: `f34940d6f90961197047241fb493d51355417b15`).
- CI: https://github.com/erland/mcp-lego-renderer/actions/runs/46589527575 (run #10, success).
- Artefakt: https://github.com/erland/mcp-lego-renderer/actions/runs/46589527575/artifacts/15459365035 (53016 bytes, 10 filer, tidsbegränsad retention).
- ZIP SHA-256: `8699afaf2c53a87e5c0d73cf54fa5a735afb6e9e947437d300d42cca3f8e4629`.
- PNG SHA-256: `cfd650615a4802f581a1223162787834e4c2102d402dac2aecc36f9942919fb5`.

## Resultat
ZIP har hämtats och integritetskontrollerats; bildens hash överensstämmer med rapporten. PNG öppnad och visuellt granskad. 800 × 600, RGB, blå grundplatta (3020), röd 2×2 (3003) och gul 1×2 (3004) från roterad delmodell. Synliga delar, färger och orientering är förenliga med fixture. Bilden ligger tätt mot övre och undre kant (icke-bakgrundens bounding box 41,0,752,600); förbättra kameramarginal i DEV-003/004. PoC-kriteriet för visuellt rimlig modell godkänt; inte en godkänd produktionsbild eller fysisk byggbarhetskontroll.

Renderingskommando: `xvfb-run -a /usr/bin/LDView /poc/fixtures/model.mpd -LDrawDir=/opt/ldraw -SaveSnapshot=/out/model.png -SaveWidth=800 -SaveHeight=600 -SaveZoomToFit=1 -AutoCrop=0 -SaveAlpha=0`.

Rapporterad tid 0.41207692000000407 s (subprocess inklusive Xvfb; en liten fixture, ej generell prestandagaranti). Färgpixlar: röd 73138, blå 70043, gul 118120. Saknad direkt del: REJECTED av fixture-gaten. Full parser återstår i DEV-003. Samtliga CI-steg PASS. Loggen har en icke-blockerande XDG_RUNTIME_DIR-varning.

## Versionslås och licens
- Ubuntu: `ubuntu@sha256:562111b88caa79c71391c0c4d3c2114a7d5c35915c20561fd893cb1e07929e6b`.
- LDView Qt5 4.7: https://github.com/tcobbs/ldview/releases/tag/v4.7 ; SHA-256 `f5527d42fdf56e64a66853c6f36c50139241728bb2c3255f880d8e8b9660d7ad`. Upstream anger GPL-2.0: https://github.com/tcobbs/ldview .
- Officiellt LDraw complete.zip: https://library.ldraw.org/library/updates/complete.zip ; SHA-256 `5aa29ab0e89f8956922eb3ccee8bdc98b99c1b51f2766ca3419315b9ad210241`. Hämtad i CI 2026-12-01; LDConfig-header UPDATE 2026-11-09; aktuell publicerad biblioteksrelease 2026-11 enligt https://library.ldraw.org/updates/view2611 ; exakt bytesversion identifieras av hash, inte av antaget releasenummer. Licensfiler listade i artefakten: CAlicense.txt, CAlicense4.txt, CAreadme.txt. Upstream-avtal beskriver CC BY 4.0 och CC0: https://library.ldraw.org/documentation/licenses-and-legal/ldraworg-contributor-agreement . Kontrollera enskilda filers villkor och uppfyll attribution/GPL-distributionskrav innan publicering av worker-image (DEV-004/011). Ingen tredjepartskod eller delgeometri har publicerats i detta repo.
- APT endast signerade Ubuntu-index från snapshot 20261130T000000Z, ingen fallback, TLS med CA-bundle från CI-värden; installerade paketversioner i packages.txt. GitHub Actions låsta till commit-SHA. Hashlås stoppar ändrad LDraw-zip; långsiktig arkivering och helt hermetisk build (inklusive bootstrap CA) är kvarvarande produktionsförbättringar.

## Historik
Tidigare lokal miljö saknade LDView/Docker. CI #2 HTTP 403 vid release-API; CI #6 hämtade beroenden men saknade CA-certifikat för snapshot. Korrigerat genom verifierade hashvärden, signerade snapshot-only APT-källor och CA-bootstrap. CI #10 passerade med låsen. Ingen implementation ändras i denna completion-only commit.
