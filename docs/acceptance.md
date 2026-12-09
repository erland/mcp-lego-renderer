# Acceptans
| ID | Test | Koppling |
|---|---|---|
| AC-001 | En riktig LDraw fixture renderas, inklusive rotation och delmodell; saknad del avvisas. | FR-001–003 |
| AC-002 | Flerstegs-MPD med ROTSTEP och delmodeller ger korrekt kumulativ geometri, antal delar per steg och BOM; PDF visas med läsbara bilder. | FR-004–005 |
| AC-003 | Modell utan steg kan renderas men PDF-verktyg signalerar BUILD_SEQUENCE_REQUIRED. | FR-004–005 |
| AC-004 | Native upload, text och base64 ger samma hash för identiska bytes; SSRF, timeout och oversize avvisas. | FR-001, NFR-001 |
| AC-005 | Ägare A kan inte läsa, ändra, ladda ned eller använda B:s modell, jobb, artefakter eller Modal-konto. | FR-006–011 |
| AC-006 | Faktiska PNG bytes via MCP image content; verifierad PDF nedladdning via privat webbsession. | FR-006 |
| AC-007 | Google/OAuth login genom faktisk ChatGPT klient, scope, refresh och kontoägarskap. | FR-007–008 |
| AC-008 | Explicit owner-billed Modal-körning i sandbox, artifact manifest, timeout/cancel och inga automatiska duplicerade jobb. | FR-008–010 |
| AC-009 | Coolify migration, health, restart, backup/restore och versionerad rollback enligt dokumentation. | NFR-001–006 |
| AC-010 | Riktig builder-MPD (~100 delar), bild överensstämmer visuellt med Studio. Bygginstruktion endast med faktisk validerad byggsekvens. | FR-003–005 |
| AC-011 | Kvot, radering, staging cleanup och recovery fungerar. | FR-010–011 |

| AC-012 | Två modeller med samma namn; v1/v2/v3 och samtidiga uploads, unika monotona nummer, exakt bytes/hash, gamla versioner oförändrade, raderade nummer återanvänds inte, misslyckad upload ingen tom modell. Två ägare, RLS/FK och DB-rollprofiler. | FR-019–020, NFR-001 |
| AC-013 | Verklig MCP/HTTP/DB: create/upload/list/get/version/source, text/base64/native med oförändrade gränser och SSRF; scopes, okänt/främmande ID 404/NOT_FOUND; generera endast explicit version, job/hash/idempotens och artefakter i rätt version; ingen compute vid läsning. | FR-001–002, FR-020–021 |
| AC-014 | Modellbibliotek, hela bibliotekets sökning/sortering, paginering, explicit version, senaste fil per typ, äldre jobb, tomma/fel/active/needs_recovery tillstånd; två versioner med likadana filnamn, gammal PDF inte aktuell för ny version; mobil/iPad/desktop, tangentbord och mörkt läge. | FR-014, FR-022, NFR-008 |
| AC-015 | Verklig WebKit/HTTP: verifierad PNG/PDF preview, escaped bounded CSV/JSON/original, byte-exakt download, owner/session, signed expiry/revocation, fel hash/raderad/okänd, fasta MIME, no-store och CSP; ingen Modal, extern resurs eller oavsiktlig signering. | FR-006, FR-015–016, FR-023, NFR-001 |
| AC-016 | Kvoter för grupper/versioner/source/artifact/fysisk disk, explicit delete med aktiva/osäkra jobb blockerade, last-version-regel, nummer ej återanvända, kvot återfås, dedup/GC och receipts utan replay; avsedda filer kvar efter tidigare 30/90 dagar. | FR-010–011, FR-019, FR-024 |
| AC-017 | Fresh DB och tom legacy-domän prefixupgrade med checksum/rollbindning och auth/settings/Modal bevarade; populär legacy-domän nekas utan explicit offline-reset, isolerad verifierad reset/restore/rollback med syntetiska data, inga blandade versioner eller providerreplay. Release/live separat. | FR-025, NFR-001, NFR-004 |

CI utan live credentials måste köra verklig lokal Linux rendering. Auth/Modal simulering rapporteras som test, inte live. DEV-012 är obligatorisk live-gate för produktionsrelease; utgifter kräver separat uttryckligt godkännande.

Privat pilot: DEV-012B-REPAIR kräver verifierad ägarrelease och manuell retry för befintlig tag, exakt källrevision, inert bootstrap och privat/negativ registry-grind i CI. DEV-012B kräver faktisk ägarbekräftad privat GHCR-ACL, autentiserad pull och anonym nekad åtkomst, endast eget Google-konto, inga Modal-jobb. Fullständig extern distribution och DEV-012C Modal-import kvarstår separat.

DEV-012A-SIMPLIFY-DB: verklig PostgreSQL 16-test för alla fem partitioner av tre logiska loginroller, godtyckliga identifierare, initial migration/prefix-uppgradering med bevarad data och historik, produktions-CLI med oförändrade roller, default-URL, superuser/olika DB/ändrad rollbindning nekas, owner-scope och dispatch-claim/cancel, separerad roll får inte ändra RLS eller role_binding, separat dispatcher får inte läsa OAuth eller uppdatera Modal. Faktisk Compose med tre logins samt en login (endast DATABASE_URL), API-start och omstart, restore-regression, inga kostnader eller externa tjänster. Ägarprofilens begränsning är dokumenterad; ingen automatisk ombindning av befintlig DB.

DEV-012A-SIMPLIFY-DB konfigurationstillägg: samma fem verkliga PostgreSQL-profiler med split-läge och URL-läge, distinct testlösenord med URI-reserverade tecken, procentsekvenser, dollartecken, citat, backslash, Unicode och blanksteg; produktions-CLI uppgraderar med split, återstartar med URL utan ombindning. Negativa konfigurationstester (blandade lägen, saknade värden, port/host/sslmode och separat login utan lösenord). Faktisk Compose med tre URL-logins, tre split-logins och en split-login med bokstavligt dollar-/URI-lösenord, verifierad credentialfördelning utan utskrift och nekad blandad konfiguration före API-start. Inga nya produktionsbehörigheter, inga riktiga lösenord i CI.

DEV-012B-REPAIR public images: faktisk källinventering (Ubuntu signed source/version, samtliga .dsc SHA-256-filer; LDView exact source/paketering; signed Node source och binärmatchning; original LDraw och fullständiga notices inklusive granskade npm-gap). Källarchive-assets måste vara verifierade före produktions-push. Fake registry/API-test: saknad/korrupt source asset, unscanned image, befintlig tagg, oklara svar, remote digest/config mismatch och HIGH/CRITICAL stoppar; tre versionerade images och manifest vid success. Compose main LEGO_VERSION-interpolation, faktisk migration/restart/restore, offline-digestläge och metadata: korrekt Git-revision/tag/registry/digest; felaktig eller saknad metadata, för stor body, blandade lägen och latest nekas. Ingen live GHCR-publicering/synlighet i PR. Verifiera live public access och käll-assetnedladdning först under DEV-012B; ingen Modal utan separat godkännande.


## Aktuell liveacceptans
Historiska privata GHCR-krav ovan är ersatta av beslutet om publika versionerade images i ADR-009; tjänsten förblir privat. Faktisk status och kvarstående manuella/live-gates finns i [live-acceptance-status.md](live-acceptance-status.md). Teknisk CI PASS ersätter inte dessa. Ägarbeslut 2026-12-07: IMP-001B–E får implementeras med full teknisk CI före kvarstående liveacceptans. Slutför DEV-012B/C och optimerad live-regression i IMP-001F före produktionsgodkännande. Inga säkerhets-, licens- eller publiceringsgrindar upphävs; release, driftsättning och compute kräver separat ägarbeslut.

## CHANGE-001 – acceptans
AC-012–017 tillkommer, relevanta AC-001–011 behålls. Äldre livebevis gäller exakt historisk version, inte automatiskt PASS för v2. Testa verklig DB/HTTP/MCP/WebKit/Docker. Ingen release eller betald Modal i A–G. Resetbeslut upphäver inte backup/restore, isolering, provider-cleanup, no-replay, kvoter eller live-gates. F2 efter G: nya disponibla v2-fixtures efter separat reset/release/deploybeslut, verifiera att gamla v1-ID:n avsiktligt är otillgängliga. DEV-013 separat. Se change-001-model-library.md.

G-kandidatens sammanhängande tekniska acceptans AC-012–017 är verifierad i PR #50; revisionsbunden evidens finns i [change-001-model-library.md](change-001-model-library.md). V2-liveplanen i [imp-001f-live-plan.md](imp-001f-live-plan.md) ersätter den historiska v1-körplanen; ingen livegate godkänns enbart av G.

AC-017 H-tillägg: verklig PostgreSQL/Compose med uttrycklig LEGO_ALLOW_LEGACY_RESET=1, default-refusal, exakt prefix, felaktig flagga, aktiva/osäkra jobb, andra anslutningar, enable-flaggor, atomisk rollback vid sent DDL-fel, auth/settings/Modal och gamla checksums bevarade, orphan-GC, upprepad deploy med flaggan kvar bevarar ny v2-fixture. Ingen live-reset i CI.

DEV-013C teknisk liveevidens: [dev-013c-live-acceptance.md](dev-013c-live-acceptance.md). AC-010 delvis verifierad: riktig builder-MPD, actual PNG och A4-PDF, Studio-jämförelse kvar. För CHANGE-002 gäller dessutom presentationskriterierna i [planen](change-002-instruction-quality.md), utan ändring av tidigare AC.

IMP-003: ägarbeslut avvecklar tidigare specialbyggda käll-/licensautomationsgrindar och datumlåst APT. Bevara faktisk säkerhets-/funktions- och imageintegritetsverifiering, manuell licensuppfyllelse före publik distribution, historiska assets och övriga livegates. Se [IMP-003](imp-003-build-simplification.md).

IMP-003C: verifiera publicerad tag/revision, tre exakta digest-referenser, faktiskt image-ID i säkerhetsrapport, versionsbunden npm audit, negativa fall (saknad manifest/image, fel digest, fel revision/plattform, skannerfel) och read-only veckoflöde. Befintliga HIGH/CRITICAL i en publicerad release ska framgå och stoppa schemalagd/manuell scan-status, inte döljas. En full slutskanning med oförändrad publiceringsgrind kvar; ingen dubblerad scan i worker-/PR-CI. Historiska krav på source-asset-grind är ersatta av ägarens IMP-003-beslut.

IMP-003E ersätter tidigare automatiserade source/scan-before-push och historiska storleks-/lagerkrav. Kräv två verkliga CI-jobb på exakt kandidat: service/PostgreSQL/WebKit och production med core/worker PNG/PDF, transfer/dispatch, index-/integritetstest och Compose inklusive migration/restore. Registryfria testsäkerställer endast ägarstyrd versionerad release, inga överskrivningar, saknat/felaktigt testat image-ID stoppar, remote manifest/config digest matchar, nya manifest utan securityReportSha256 samt läsning av äldre manifest. Sårbarhetsskanning endast veckovis/manuellt med rapport/failure; ingen releaseblockering. Tidigare livegrindar och manuell licensuppfyllelse kvar. Ingen faktisk publicering i PR.
