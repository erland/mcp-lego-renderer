# IMP-001A – verifierad image-baseline

Avstämning 2026-12-07. IMP-001A tekniskt COMPLETE; inga produktionsimages ändrade, ingen release/merge/deployment/Modal i färdigställandet. Liveacceptans är separat och fortfarande en grind före IMP-001B.

## Evidens

PR [#21](https://github.com/erland/mcp-lego-renderer/pull/21) är redan mergad. Head 7f7d834f2a603c9fb6408934f4380ecb0bafcfc7; PR-CI byggde revision 6393c32f5e308449fbaf2b4f7e8e9c8916203b1b, vars Git-tree 57be9981da34c184683aef407482a0ab4b7ad286 är identiskt med mergad main f26f7f272de041c28fde3ee35a6d062c360f5109. Fem PR-flöden och fem main-flöden completed/success, inklusive verklig renderer, PostgreSQL, Compose, säkerhetsskanning, distribution notices och källreferenser i PR. Run-ID:n finns i work-status.yaml. [DEV-004 PR-run 47709313988](https://github.com/erland/mcp-lego-renderer/actions/runs/47709313988), job 146271035238, artifact 16012489331 (ZIP SHA-256 eae3288f4931e3c4f895681997a7b8bfc771c9dabd8c1e1982a1784ad6beed8b), `deployment/image-size-report.json` SHA-256 b94dee8db8461079dc694e0fcca3ba560d4b06c99b57b4ae40f8fa0732ad242f. JSON läst ur faktisk nedladdad artefakt, inte bara logg. Alla tre mätunit-tester PASS. [Main-run 47709825847](https://github.com/erland/mcp-lego-renderer/actions/runs/47709825847) upprepar exakt samma image-, katalog-, input-, paketantal- och lagersammanfattning. Artefaktens retention 14 dagar; nyckeltal och identiteter bevaras här för framtida jämförelse.

## Baseline (linux/amd64, Docker Engine 28.0.4, API 1.48)

| Image | Docker inspect bytes | RootFS-lager | OS-paket | Installed-Size KiB |
|---|---:|---:|---:|---:|
| API | 1329564197 | 17 | 266 | 463634 |
| Dispatcher | 706176114 | 15 | 269 | 462206 |
| Renderer | 1159877841 | 9 | 266 | 463634 |

Image IDs för PR-mätningen:
- API sha256:33131c9883ddb2a2818fcc2e31bcc258e6138c4adc4dd1bc51b12a5869b977d1
- Dispatcher sha256:4fd753127bc66d7f08f7214c8917219531fa46b73cd3386f78eb1968a28e1647
- Renderer sha256:12b2d592d1fab9588aad1337c66e52e4034dc97df90a432b33bc49814aa9940a

27 distinkta diff-ID:n: 4 gemensamma för alla, 5 gemensamma API/renderer, 7 enbart API, 11 enbart dispatcher, inga enbart renderer. Summa inspect 3195618152 bytes; inte fysisk disk eller komprimerade registry-bytes. Dela inte storlekar mellan lager baserat på historiaordning.

## Största history-poster (bytes, exakt Engine-värde)

| Post, identifierad från Dockerfile och rapport | API | Dispatcher | Renderer |
|---|---:|---:|---:|
| Installation LDView + uppackning LDraw | 556157644 | — | 556157644 |
| Rendererberoenden apt | 387223672 | 387223672 | 387223672 |
| complete.zip COPY | 137100624 | — | 137100624 |
| Node-binär/bygglager (övrig history-post, härledd från Dockerfile) | 124835376 | 124835376 | — |
| Ubuntu-bas (övrig history-post, härledd från Dockerfile) | 78204823 | 78204823 | 78204823 |
| Python venv/Modal-installationslager | — | 70854890 | — |
| node_modules COPY (härledd från Dockerfile) | 44474677 | 44474677 | — |
| LDView deb COPY | 966690 | — | 966690 |

Rapporten klassar LDView + LDraw-steget som apt_install p.g.a. apt-get check; det är inte enbart ett apt-paketlager. History-etiketterna är härledda från Dockerfile, inte bevisad en-till-en-koppling till diff-ID:n.

Största OS-paket är identiska i alla tre (metadata Installed-Size KiB, samtliga har värde):

| Paket | KiB |
|---|---:|
| libllvm20:amd64 | 140245 |
| mesa-libgallium:amd64 | 42585 |
| libicu74:amd64 | 35919 |
| fonts-urw-base35 | 15560 |
| libc6:amd64 | 13432 |
| libqt5gui5t64:amd64 | 12859 |
| libpython3.12-stdlib:amd64 | 9034 |
| python3.12-minimal | 7928 |
| perl-base | 7919 |
| libqt5widgets5t64:amd64 | 7514 |

Kataloger (apparent bytes): LDraw 548392648 (API/renderer), node_modules 44475008 (API/dispatcher), dist 229936 (API/dispatcher), Modal-venv 66004206 (dispatcher), renderer-kod 43092 (renderer). Input complete.zip 137100624 bytes, SHA-256 5aa29ab0e89f8956922eb3ccee8bdc98b99c1b51f2766ca3419315b9ad210241; LDView deb 966690 bytes, SHA-256 f5527d42fdf56e64a66853c6f36c50139241728bb2c3255f880d8e8b9660d7ad.

## Slutsats och nästa steg

Mätningen stöder IMP-001B–E. Dispatcher ärver 387 MB rendererberoenden som omfattar annat än dess nödvändiga Python/systempaket; hela lagret är inte en garanterad besparing. API innehåller 548 MB LDraw-geometri och ärver dessutom 137 MB zip-lager. Rendererns två arkivlager omfattar 138067314 bytes tillsammans; eliminering kan spara ungefär denna history-storlek i respektive image som ärver dem, men inte dubbelt på disk när lagren delas. LDraw-index måste bevara exakt valideringssemantik och versionsbindning. Ingen målprocent fastställs innan faktiska jämförbara mätningar. Baseline avser lokala CI-images, inte registry eller faktisk unik Coolify-disk. Inga ändrade produktionstekniska beroenden eller grindar i completion.

Följ befintliga DEV-012B/C live-gates enligt docs/live-acceptance-status.md; senaste dokumenterade AT-01 var köad och REPAIR-07:s driftsatta återhämtning ej verifierad. Ingen ny MCP/Modal-kontroll under detta completion-steg. Slutför liveacceptans före IMP-001B. DEV-013 behåller sitt ursprungliga integrationsscope.
