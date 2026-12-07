# IMP-001D – Kompakt LDraw-index

Bas 1a33c4f898cf268b50be731490bfd60e5dbea6b7, mergad PR #26. IMPROVE, ingen ändring av funktionellt kontrakt. API har kvar samma fasta preflight-path och Node timeout/JSON-kontrakt; egen Python-adapter med exakt samma gränser och oförändrad renderer.core. Ingen ändring av renderer/dispatcher, Compose, DB, lockar, auth, kvoter eller jobben. 

## Indexformat och skydd
Kanonisk UTF-8/ASCII JSON (schema 1, sorterade unika delnamn, färgkoder, alla .dat-primitivvägar inklusive underkataloger och uteslutna kolliderande delnamn). Genereras två gånger offline från hashverifierat låst rendererbygge; jämför exakta bytes. Arkiv-SHA, core-SHA och tidigare verifierade del-/färgmängdshashar kontrolleras. Separat root-ägd read-only SHA-256-pin bakas in i API, inte i uppladdad modell. Strikt max 2 MiB, kanonisk representation, exakta fält/schema/version/uppsättning och kontrollsumma vid varje preflight. Fel ger befintlig säker RENDER_FAILED, ingen fallback, ingen ändring av originalbytes. Detta är integritetsskydd för betrodd image, inte en signatur mot root-angripare. Inga nätverksanrop eller extra tjänster. Behåll fullständig LDraw i renderern och samma rot-notices plus LDConfig i API; inga geometrier/arkiv i API. Rollback via tidigare samordnad LEGO_VERSION; ingen migration.

## Verifiering
Exhaustiv direkt likhetskontroll av faktiska hela del-, primitiv-, uteslutnings- och färgmängder mellan renderer och API, byteidentiska core/__init__, Python-version och alla bevarade LDraw-notices. Samma 21 positiva/negativa preflight-fixtures som C, plus 17 korruptions-/versions-/pin-/formatfall inklusive verklig CLI med saknat, korrupt och felversionerat index. Kontrollera nonroot, read-only pin, inga geometry dirs. Befintliga CI-gates, scanner, source inventory, release och Compose kvar. Mät API mot C (839686718 B), indexbytes och faktiska katalogstorlekar, kvarvarande 1 MiB driftgrind för oförändrade images. 

## Källåtkomst
Första CI kör med tidigare baslinje: ny build-input fingerprint avsiktligt blockerar source-gate tills faktiska inventeringar och notices granskats. Ingen ny dependency; bevara exakt tidigare licensbytes och arkivproveniens, full källåtkomst via samma låsta LDraw-distribution. Efter granskning lägg till exakta generator/loader/adapter-fingerprints i baseline, uppdatera ändrade build-input Git objects; full CI igen. Ingen automatisk godkänning av nya värden. Ägarbeslut: återstående liveacceptans i IMP-001F. Ingen merge, release, driftsättning eller Modal.

## Candidate results – first CI revision
[DEV-004 run 47770338005](https://github.com/erland/mcp-lego-renderer/actions/runs/47770338005), actual checkout 32b7b0fd7607fde971fb00a1d6d1296cf070d2d9, artifact 16038690263, independently verified ZIP SHA-256 253bda0ceedff3c24bf3b961d969167a48b0b5c766a7b44863d282e247c2d120, image-size-report.json SHA-256 df339e480273f943fd2bdd64750fc5bb55be2e49148d51a2909ea834af8c2ac9. Four other workflows PASS, service 65/65 and WebKit 1/1 PASS. DEV-004 build, Compose, actual full-set equivalence, 21/21 fixture parity, 17/17 corruption cases, scan, notices and size comparison PASS. Strict source gate alone fails as intended pending review.

| Image | IMP-001C bytes | Candidate bytes | OS packages |
|---|---:|---:|---:|
| API | 839686718 | 291804534 | 113 |
| Dispatcher | 357843041 | 357843041 | 113 |
| Renderer | 1159847830 | 1159847830 | 266 |

API saves 547882184 bytes (65.25%). /opt/ldraw API 506533 apparent bytes vs 548392648 previous; generated index 396960 bytes, identical twice, SHA-256 6f22c2fcb35d292600ef9772922e49b78b86492a0292b49a73ac2d967aa14ae3. API layers 13 -> 15; distinct/shared layers across three 33/4. Not unique host-disk savings. Complete sets: 25235 parts, 322 colors, 2866 primitive relative paths, 0 excluded collision names; exact direct equality against full renderer library. Primitive-set SHA-256 065ce68728211481fc0ea9af9a65f67de2e129a5bc0e571fed9fa08edf9d1e14. Corrupt-index rejection and real CLI fail-closed verified. Actual old/new artifact comparisons confirm identical OS rows, source inventory, npm coverage, Python inventory, all notice paths/content and all 21 previous fixture outputs. HIGH/CRITICAL zero. Reviewed build fingerprints updated; final full CI required.
