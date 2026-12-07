# IMP-001F – tekniskt releaseunderlag (F1)

2026-12-07. Verifierad main d495bf533e765341c42dfc8b7962a47926ee8cd4, tree 592c7adab5be7d28edb23d77d7a10ddfe341ab18. PR #28 mergad. F1 är teknisk verifiering och dokumentation, inte F2 liveacceptans. Inga ändrade runtime-, test-, bygg-, migrations-, Compose-, source- eller releasefiler. Ingen release, deployment eller Modal.

## Mätresultat

Sex faktiska CI-ZIP:ar hämtades och SHA-256 verifierades lokalt. Samma schema, linux/amd64, Docker Engine 28.0.4. Exakta Docker Engine Size i byte.
| Steg | API | Dispatcher | Renderer | Summa | Lager API/dispatcher/renderer | Distinkta | Delade |
|---|---:|---:|---:|---:|---|---:|---:|
| A | 1329564197 | 706176114 | 1159877841 | 3195618152 | 17/15/9 | 27 | 9 |
| B | 1329565409 | 357846579 | 1159877841 | 2847289829 | 17/15/9 | 29 | 9 |
| C | 839686718 | 357843041 | 1159847830 | 2357377589 | 13/15/9 | 31 | 4 |
| D | 291804534 | 357843041 | 1159847830 | 1809495405 | 15/15/9 | 33 | 4 |
| E | 291808074 | 357846579 | 1021810527 | 1671465180 | 15/15/7 | 31 | 4 |
| F-main | 291804534 | 357843041 | 1021780516 | 1671428091 | 15/15/7 | 31 | 4 |



A→F: 3195618152 → 1671428091 byte, -1524190061 byte (-47,696%). API -78,05%, dispatcher -49,33%, renderer -11,91%. API:s /opt/ldraw 548392648 → 506533 apparent bytes, index 396960 bytes. OS-paket A→F: API 266→113 (463634→126892 installed KiB); dispatcher 269→113 (462206→126892 KiB); renderer 266 oförändrat (463634 KiB). Delade diff-ID:n 9→4; distinkta 27→31. History-rader är inte bevisad 1:1 mot diff-ID. Ingen exakt fysisk besparing, komprimerad pullstorlek eller rootfs byte-reproducerbarhet påstås. Renderer ligger normalt hos Modal, inte Coolify. Mät fysisk disk före/efter separat enligt F2-plan, utan att hämta renderer enbart för mätning eller pruna rollback-images.

## Spårbar evidens

Varje rad: faktisk checkout, CI-run, ZIP-artifact-ID, verifierad ZIP SHA-256 och image-size-report.json SHA-256. Arkiven har begränsad retention; bevara erforderlig evidens före expiry.
- A: [run 47709313988](https://github.com/erland/mcp-lego-renderer/actions/runs/47709313988), [artifact 16012489331](https://github.com/erland/mcp-lego-renderer/actions/runs/47709313988/artifacts/16012489331); checkout 6393c32f5e308449fbaf2b4f7e8e9c8916203b1b; ZIP eae3288f4931e3c4f895681997a7b8bfc771c9dabd8c1e1982a1784ad6beed8b; report b94dee8db8461079dc694e0fcca3ba560d4b06c99b57b4ae40f8fa0732ad242f.
- B: [run 47758938903](https://github.com/erland/mcp-lego-renderer/actions/runs/47758938903), [artifact 16033271998](https://github.com/erland/mcp-lego-renderer/actions/runs/47758938903/artifacts/16033271998); checkout f927a45af19dd7b51e861f1a33a41866c382b239; ZIP 2068a72d05cb2a3df3ffc63287f852ec1ec1c121375936efd7b82ce15f21663b; report cf4424b23e934646e10a282642952a439a9621aa29c5a66da5d7ead59004c65d.
- C: [run 47768073932](https://github.com/erland/mcp-lego-renderer/actions/runs/47768073932), [artifact 16037371362](https://github.com/erland/mcp-lego-renderer/actions/runs/47768073932/artifacts/16037371362); checkout 99474d47c010cd349d3c4dc8829054fd4d2f5f70; ZIP a9ba077298adcedfa43fa35b64c72ae42993765d5af4672a4ebbceb0c241a487; report 7a9656968d831634e4cc3a68155c307d62b7451070dc42a4006f758f852be305.
- D: [run 47771239532](https://github.com/erland/mcp-lego-renderer/actions/runs/47771239532), [artifact 16038471734](https://github.com/erland/mcp-lego-renderer/actions/runs/47771239532/artifacts/16038471734); checkout a65b3e98c1935b3f2fe9c818c2b6ff095067354c; ZIP 74e8d98b8325bb4897fbd299cc1014d3c75e24da04718f97c40190a163fdef97; report cdf3308916801c6b523d1e0d43e6c7dc39254d051515191e3e180dffeadfa600.
- E: [run 47781409801](https://github.com/erland/mcp-lego-renderer/actions/runs/47781409801), [artifact 16043022522](https://github.com/erland/mcp-lego-renderer/actions/runs/47781409801/artifacts/16043022522); checkout 1d07009a3af2308640c69ef08f708c4abb538753; ZIP f06d32e8644926cd100eb19aea68f0544e84623ca14012e1e9d6cc03512a6595; report 415150282a6df3116f6cfd2073adda1cee3ad6080dcc3670f2668ca9c05e555c.
- F-main: [run 47804550084](https://github.com/erland/mcp-lego-renderer/actions/runs/47804550084), [artifact 16053880247](https://github.com/erland/mcp-lego-renderer/actions/runs/47804550084/artifacts/16053880247); checkout d495bf533e765341c42dfc8b7962a47926ee8cd4; ZIP 3787d85cd9e4fec119049b2470740bc3b5fad2839d6ab07b53549d3818921645; report 33318217a6e9ae263165034d63b5ed03ccbab3ab6b12e07ea6fe3390e046a5d7.

## Integrerad regression och säkerhet

Main fem workflows completed/success: [run 47804550235](https://github.com/erland/mcp-lego-renderer/actions/runs/47804550235), [run 47804550126](https://github.com/erland/mcp-lego-renderer/actions/runs/47804550126), [run 47804550084](https://github.com/erland/mcp-lego-renderer/actions/runs/47804550084), [run 47804550278](https://github.com/erland/mcp-lego-renderer/actions/runs/47804550278), [run 47804550228](https://github.com/erland/mcp-lego-renderer/actions/runs/47804550228). DEV-004 job 146578964586: faktiska worker-, transport-, MCP-, Compose-, scan-, notices- och storleksgrindar PASS. DEV-005–011 job 146578964495: 65/65 + WebKit 1/1 PASS. Release-control job 146578964382: tag/retry/revision, source-before-push, no-overwrite, remote digest/image, security och Compose-kontrakt PASS utan registry writes. Viktigt: strikt public-source prepare är SKIPPED på main push, inte PASS; det passerade i PR #28:s verifierade implementation och ska passera igen i denna PR. Release publish bygger om och kör aktuell scan/source-gate innan push.
- B: minimal dispatcher, 113 paket; migration, DB recovery och no-replay kvar. C: full library-equivalence i C, 21/21 fixture. D: main genererar index två gånger exakt SHA-256 6f22c2fcb35d292600ef9772922e49b78b86492a0292b49a73ac2d967aa14ae3, 25235 parts, 2866 primitives, 322 colors, 0 excluded collisions, 21 fixtures, 17 corruptions. Rapport SHA-256 ee67a8cb5526466d94a1cb8108df2163be0eb5fb4af04ef5513d03db1074fa76. Samma index/fixture/notice-innehåll som E, endast image-ID skiljer.
- E: verklig offline jämförelse mot tidigare Dockerfile på samma deps/inputs. Main 1159847830 → 1021780516, exakt 138067314 byte (arkivbytes), 9→7 lager. 37815 library files, 548392648 file bytes, LDView 54 av 56 registrerade paths (samma två frånvarande manualsidor i båda), renderer code/provenance/OS-inventory identiska mot referens. 16 jobs inkl. 4 negativa, 11 PNG och 15 PDF-sidor pixelidentiska, 2 PDF-texter, 2 CSV/12 JSON, 12 normaliserade manifests. Raw PDF/rootfs byte-reproducerbarhet ej påstådd. Rapport SHA-256 d9fd3e91373518227e500d3810395f346b2b4807f8a9b3f491339a15533095df; samma inventory och regression som E. Skillnad i image-ID, revision, archive diff-ID och små byggstorleksvariationer inom tidigare tolerans.

## Paket, licenser, source access och kvarstående risk

Lokalt granskade fulla E/F-main source TSV/coverage, samtliga notice-paths och SHA-256 per fil (API 497, dispatcher 645, renderer 288): byteidentiska; OS packages och directory metrics identiska; source union A→F oförändrad (180 source/version pairs, SHA e6ad211e786cc2e04b0ed4dc164ad6afd1a5e462587df69896cd86c22606457b). Python inventory/notice hashes oförändrade, alla wheel-install records lika (pip environment kernel AWS/Azure skiljer; distributionsrapportens revision/image-ID skiljer). LDraw/LDView inputs samma exakta bytes/hash. Samtliga 19 granskade Git objects matchar main. Ingen ny dependency/source version eller noticeändring efter E; ändra inte baseline-fingerprints. Se deploy/source-access-review.md och third-party.md. Detta är teknisk kontroll, inte juridiskt besked: ägaren måste verifiera faktisk fortsatt komplett motsvarande källåtkomst, inklusive patches och tillämpliga villkor, för mottagare före distribution. Publicera endast aktuella referenser/notices/index/manifest enligt source-access contract 2; ingen automatisk tredjepartskällarkivering. Egen kodlicens ej beslutad.

Trivy 0.76.2 + npm audit på main: HIGH/CRITICAL 0 rapporterade, npm audit 0. MEDIUM/LOW per image 152/7 API, 157/8 dispatcher, 284/21 renderer (inte unika CVE). Ny scan vid faktisk release, acceptera kvarstående risk uttryckligen. En-DB-login-pilotens RLS-begränsning, live proxy/egress, cross-owner, backups och debiteringsisolering kvar.

## Beslut och nästa steg

Tekniskt underlag verifierat på main; denna dokumentations-PR kräver fem gröna kontroller inklusive strict source gate. F1 får markeras PASS först när dessa passerat; IMP-001F, DEV-012B/C/012 är IN_PROGRESS/PENDING tills F2 verifierats, DEV-013 oförändrad. Produktion BLOCKED, ägarens uttryckliga separata release-, deployment- och costbeslut krävs. [F2 körplan](imp-001f-live-plan.md). Den nya releasen är inte skapad; senast observerade publicerade tag 2026-12-07 v0.5.15 (inte bevis på aktuell deploy). Välj ny oanvänd tag efter grön merge, verifiera faktisk tag/revision. Ingen automatisk replay eller nya jobs.

