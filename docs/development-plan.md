# Utvecklingsplan
Ett steg per prompt. Aktuell exekveringsstatus och nästa steg finns i `.system-builder/work-status.yaml`. Om en obligatorisk gate misslyckas: REPAIR före nästa steg. Vid faktisk implementering granskas scope och verifiering, och status/traceability uppdateras.

## DEV-001 – Linux-rendering PoC
- Beroenden: Ingen
- Leverans: Pinnad Linux-image, LDView, officiellt LDraw, syntetisk enkel MPD med delmodell, färg och rotation. Dokumentera kommando, version, licens och reproducerbar körning.
- Verifiering och done: Verklig PNG med giltig signatur, dimensioner, synliga delar och visuellt rimlig modell; saknad del får inte passera. Mät tid. Ingen Modal.

## DEV-002 – PDF PoC
- Beroenden: DEV-001
- Leverans: Verifiera PDF utan interaktivt GUI från fixture med flera STEP, ROTSTEP och delmodell. LPub3D-försök misslyckades; använd ADR-002-reservlösning (LDView + ReportLab). Dokumentera faktisk CLI, versioner och Xvfb.
- Verifiering och done: Verklig PDF, sidor, bilder, dellistor och byggordning granskas; utan steg avvisas. Vid blockerare dokumentera alternativ och gör REPAIR före nästa steg.

## DEV-003 – Renderer core och säker MPD-preflight
- Beroenden: DEV-001, DEV-002
- Leverans: Implementera parser och begränsningar, referensupplösning, step manifest, BOM och adaptergränssnitt.
- Verifiering och done: Tester för färgarv, submodels, cykel, traversal, missing, limits och step consistency; verklig PNG/PDF regression.

## DEV-004 – Produktions-CLI och worker-image
- Beroenden: DEV-003
- Leverans: Implementera CLI för PNG, steg, PDF och CSV; manifest, pinning och Docker.
- Verifiering och done: Lokala real-render tests, integritet och output quotas; ingen nätåtkomst vid rendering.

## DEV-005 – MCP-grund och privat data
- Beroenden: DEV-004
- Leverans: Node/TS service, PostgreSQL migration, owner model/job/artifact repos, intern testauth, HTTP MCP. Återanvänd referens efter rättighetskontroll.
- Verifiering och done: Build och real PostgreSQL/MCP tests; cross-owner negative tests.

## DEV-006 – Google OAuth och inställningar
- Beroenden: DEV-005
- Leverans: Återanvänd auth-kod/testfall selektivt; nya scope, issuer/resource, secrets, DB och settings.
- Verifiering och done: PKCE, nonce, redirect allowlist, expiry, refresh, scope/owner/CSRF tests; live deferred till DEV-012.

## DEV-007 – Filöverföring och artefakthämtning
- Beroenden: DEV-006
- Leverans: Native file, text, base64; SSRF-säker bounded fetch, privat immutable storage, download och MCP image.
- Verifiering och done: E2E transport/owner, tamper, invalid files, redirects/rebinding, exact PNG bytes, PDF download.

## DEV-008 – Personliga Modal-konton
- Beroenden: DEV-006
- Leverans: Återanvänd per-owner crypto, verifiering och settings; separat app.
- Verifiering och done: Encryption/tamper/isolation/CSRF, ingen nyckel i MCP/log, ingen delad token.

## DEV-009 – Modal controller och jobbdispatcher
- Beroenden: DEV-004, DEV-007, DEV-008
- Leverans: Jobbclaim, fixed CLI, Modal sandbox network block, transfer, timeout, cancellation, recovery, idempotency.
- Verifiering och done: Fake SDK och real DB claim, no replay, cleanup, no cost on upload, actual local rendering.

## DEV-010 – MCP-jobbverktyg och enkel portal
- Beroenden: DEV-009
- Leverans: Queue/status/cancel, image och PDF download, list/delete, quota/retention, minimal privat UI.
- Verifiering och done: End-to-end lokalt med stub worker och verklig CLI; korrekta artefakter och fel.

## DEV-011 – CI, release och Coolify
- Beroenden: DEV-010
- Leverans: GH Actions push/PR, GHCR versioned images, manual GitHub release trigger, compose migrate gate, docs.
- Verifiering och done: Build all images, compose validation, migration, no secrets, version pinning, rollback/recovery docs.

## DEV-012 – Liveacceptans
- DEV-012A: releaseberedskap, tillståndsändring av allowlist och återkallelse, licens/sårbarhetsgranskning, installationsguide och CI, ägarbegränsad privat pilotgrind. Publikt repo, privat GHCR, egen licens och extern distribution uppskjutna. Ingen release/deploy/Modal i detta delsteg.
- DEV-012A-SIMPLIFY-DB: före merge, ersätt fem manuella login-URL:er med DATABASE_URL samt två valfria overrides; verifiera nya profiler, uppgradering med oförändrade roller, omstart, RLS/grants och Compose. Ingen release/deploy. DEV-012A återverifieras före DEV-012B.
- DEV-012B-REPAIR: efter v0.5.1:s misslyckade privata GHCR-kontroll och ägarens nya beslut, ersätt privatgrind med verifierad corresponding-source-distribution före image-push; tre publika GHCR-images, compose.yaml från main och LEGO_VERSION med automatisk renderer-digest/provenance. Behåll säkerhet, regressioner, no-overwrite, migration och ägarens privata tjänstepilot. CI med verklig sourceinsamling, ingen release/synlighetsändring/drift i PR.
- DEV-012B-COOLIFY-REPAIR-01: rätta Coolify-importens volume source-fel med enkel variabel, explicit long syntax och explicita härdningsfält; bibehåll mount- och kvotkrav, LEGO_VERSION, profiler, credentials och migration. CI-kontraktskontroll (inklusive tom/saknad host path) och befintlig real Compose regression; live Coolify-import verifieras av ägaren före deployment. Ingen image-release.
- DEV-012B-CI-OPT-01: behåll alla bygg-, integrations-, Compose-, scan- och notice/inventeringskontroller. Hoppa över den kostsamma fullständiga sourcehämtningen i PR endast för explicita förstapartskod-, dokumentations-, Compose- och statusändringar med oförändrad tidigare verifierad sourceinventering; okänd path, felaktig diff, ändrat beroende/packaging/licens/workflow eller inventering kräver full hämtning. Standalone manual worker kör full sourcekontroll; releaseinsamling före push oförändrad. Unit- och Git-difftester samt full CI. Live Coolify-import är fortsatt separat godkännande före deploy. Ingen image-release.
- DEV-012B-STORAGE-SIMPLIFY-01: privat Compose-provisionerad named volume, global logisk budget + disk/inode-reserv med gemensamt transaktionslås, bibehållen ägarbudget/isolering; offline verifierad migrering av bind-data från konsistent DB-export, säker rollback och faktiska named-volume/restore/concurrency tests. Ny image-release krävs efter verifiering; ingen release eller deploy i steget.
- DEV-012B-CI-DEDUP-01: kör ordinarie fem workflows på PR och endast push till main; avbryt inaktuella PR-revisioner med workflowunika concurrency-grupper. Behåll manuella och återanvändbara release-workflows, alla verifierings- och publiceringsgrindar. Verifiera verkliga PR-runs samt frånvaro av feature-branch push-runs. Ingen image-release.
- DEV-012B-SOURCE-SIMPLIFY-01: enbart versionsbundna distributörslänkar och aktuella notices/inventering; avveckla fullcollector och alla fallback-/manualvägar för tredjepartskällarkiv. Bevara v0.5.2:s befintliga källåtkomst för täckta binärer; ändrad baslinje kräver granskad hållbar källåtkomst, aldrig automatisk sourceinsamling. Exakt image/revision-bindning, anonym åtkomst och kontrollsummor före push; behåll releasegrindar. Ingen skarp release.
- DEV-012B-SOURCE-SIMPLIFY-01-REPAIR: v0.5.3 stoppades av anonym REST 403 mot v0.5.2. Avveckla teknisk historisk releasekoppling, använd versionsbundet lokalt källåtkomstunderlag och aktuella inventeringar; autentiserad metadata för aktuell release och anonym åtkomstkontroll av dess assets. Behåll källåtkomstansvar, scan och no-overwrite. Verifiera med CI; ny tag efter merge, ingen skarp release i PR.
- DEV-012B-OAUTH-ORIGIN-01: stöd både kanonisk HTTPS-origin utan avslutande slash och exakta HTTPS-URI-regler i befintlig OAUTH_ALLOWED_REDIRECT_URIS. Behåll exakt klientbunden URI och kod/PKCE/resource-bindning, policyepoch/återkallelse, Google/CSRF/owner-policy. Testa negativa URI-varianter, DCR/authorize/token och origin→exact→origin återkallelse i verklig PostgreSQL/HTTP. Uppdatera Coolify-guide/exempel. Ingen DB-migration eller live release.
- DEV-012B-MODAL-REPAIR-01: Safari live POST till /settings/modal/connect nekades (Origin: null, Referrer-Policy: no-referrer). HTML-formulär ska använda strict-origin utan att läcka path/query; andra svar behåller no-referrer. Exakt Host/Origin, CSRF, policyepoch, sessioner, PKCE och isolering oförändrade. Säkra diagnostikhändelser utan secrets; WebKit över lokal HTTPS med verkliga HTML-formulär och PostgreSQL, simulerad OIDC/Modal, negativa HTTP-regressioner. Ingen ändring av SDK, timeout, produktionsberoenden eller live release.
- DEV-012B-WEB-UI-01: gemensam responsiv server-renderad HTML/CSS (CSP-hash, inga externa resurser/JS), startsida, navigation och felmeddelanden. Browser-download utan session initierar befintligt Google-flöde med engångsstate-bunden strikt lokal model/artifact UUID-path, återgång till fil efter callback, stoppa loop vid utebliven cookie. API 401 och ägarisolering kvar. lego_get_model_source read-only (64 KiB, exakt UTF-8 bytes och SHA-256, ingen truncering). Verifiera med HTTP/PostgreSQL och WebKit; dokumentera hittills ägarrapporterade livebevis och utred PDF-filtransport utan att introducera publik URL-token. Ingen DB-migration, nya produktionsberoenden, live release eller Modal-körning.
- DEV-012B-DOWNLOAD-01: inför explicit lego_get_download_link(kind,id) med 600 s signerad HTTPS-länk för en ägarbunden modell/artefakt, HMAC-SHA256 nyckel via origin- och domänseparerad HKDF från befintlig signing key. Bind exakt ID, typ, ägare, hash, OAuth grant/client/scope, kontrollera aktiv grant vid varje hämtning. Bibehåll privat portal, inga permanenta shares, ingen cookieändring. Fast route med query-token, no-store/no-referrer/noindex, inga råa URL:er i apploggar. Extern proxy får inte logga URL-query; kontrollera före liveacceptans. Unit/HTTP/PostgreSQL/WebKit, ingen release/Modal-körning.
- DEV-012B: uttryckligt godkänd image-release och egen privat Coolify-installation, endast ägarens åtkomst, admission/dispatch av. Google/ChatGPT/native transfer och accesskontroller. Ingen Modal-kostnad.
- DEV-012C-REPAIR-01: första ägarrapporterade livejobbet misslyckades med RENDER_FAILED efter 644 ms och tom job-worker-logg. Grundorsak ännu okänd. Finita, korrelerbara logghändelser för startup, alla dispatcher/controllerfaser, cleanup och terminal status; nya säkra DB-felkoder i migration 008 (historiska värden bibehålls). Read-only lego_check_modal_app och app-lookup före ny admission, idempotency receipts först och oförändrad account-revision-bindning. Behåll createIfMissing:false och konservativ NEEDS_RECOVERY, inga råa SDK-fel, inga nya beroenden eller debiterbara jobb. Jämför Agent Workspace/Blender Workspace. CI först, därefter separat liveacceptans.
- DEV-012C-REPAIR-02: ägarrapporterad saknad Modal-app efter REPAIR-01. Ändra från obligatorisk befintlig app till createIfMissing:true vid uttrycklig app-provisionering eller nytt bekräftat jobb (admission och dispatcher). Behåll read-only lego_check_modal_app, credential-verifiering och startup. Ny lego_ensure_modal_app med lego:write och confirmCreate:true, konfigurerat namn och personligt konto; ingen sandbox/compute eller jobbreservation från verktyget. Befintliga idempotency receipts och no-replay kvar. Mockad Modal SDK samt verklig PostgreSQL/HTTP/MCP i CI. Ingen ny migration, release, driftsättning eller betald körning.
- DEV-012C-REPAIR-03: faktisk livefaslogg visar app ensure, sandbox create/init och cleanup PASS, model_transfer FAIL efter 320 ms. Pinned Modal SDK 0.11.2 filesystem write/read använder internt fs-tools executable och annan streamingväg än CI:s Docker tee/cat; exakt providerfel ej känt. Ersätt båda filriktningar med fasta binära exec stdin/stdout till betrodd renderer.modal_io receive/read, exklusiv privat inputfil, storleksgränser, filallowlist och SHA-256-check före render/publish. Dela fasloggning i model_write, model_verify, artifact_read; befintliga säkra DB-koder. Regression för exakt bytes, gränser, symlinks, fel/cleanup och verklig offline Docker/MCP-kedja med samma transport. Ingen ny dependency/migration, env, SDK-uppgradering eller debiterbar körning.
- DEV-012C-REPAIR-04: Python Modal SDK 1.4.1 för sandbox och filkopiering, separat betrodd controllerprocess, fast beroende-/licensinventering. PR #17; teknisk CI PASS, live transfer fortsatt fel.
- DEV-012C-REPAIR-05: sanerad livscykel-, fil- och exceptiondiagnostik. PR #18; teknisk CI PASS, live sandbox exit 2 konstaterad.
- DEV-012C-REPAIR-06: nollställ ärvd Docker ENTRYPOINT endast i Modal-image, gemensam smoke/production factory. PR #19; teknisk CI och faktisk PNG PASS.
- DEV-012C-REPAIR-07: hantera pg-pool error, återanslutning/backoff och restart-policy; no-replay kvar. PR #20; teknisk CI PASS, live återhämtning ej verifierad.
- DEV-012C-QUOTA-01: operatörskonfigurerad jobbkvot (1–1000, default 10), gemensam admission och quota, oförändrade övriga skydd. Avgränsad CHANGE för att underlätta liveacceptans; CI först, se docs/dev-012c-quota-01.md. Ingen migration eller Modal.
- DEV-012C: separat uttryckligt godkänd live Modal-acceptans och debiteringsisolering efter verifierad digestbunden publik image-import och tillämpliga licensvillkor för provideråtkomst.
- Beroenden: DEV-011
- Leverans: Godkänd Coolify-installation, Google/ChatGPT login, native MPD, en explicit ägarbetald Modal jobbkörning, PNG visual analysis och PDF hämtning.
- Verifiering och done: Live evidence enligt acceptance; no paid run without authorization.

## DEV-013 – Integration med Modellbyggaren
- Beroenden: DEV-012
- Leverans: Kontraktstest med faktisk MPD från LEGO Modellbyggaren; lämna separat change-underlag för byggplan/STEP och visual QA.
- Verifiering och done: Rendering av riktig export; instruktion från fixture/ny builder när steg finns; ingen hård MCP dependency.

## IMP-001 – Image-optimering (IMPROVE, separat från DEV-013)
Oförändrat MCP-kontrakt och funktion. Se [avgränsning, verifiering och done-kriterier](imp-001-image-optimization.md).
- IMP-001A: reconciliat projektstatus, mät baseline i befintlig CI utan imageändringar. Beroende REPAIR-07 teknisk CI.
- IMP-001B: lättviktig dispatcher; beroende A. Ägarbeslut 2026-12-07: kvarstående liveacceptans skjuts upp till F, inte avskrivs.
- IMP-001C: lättviktigt API med hela låsta LDraw-biblioteket; beroende B.
- IMP-001D: kompakt, versionsbundet valideringsindex med ekvivalenstest; beroende C.
- IMP-001E: eliminera arkivlager i renderer; beroende D.
- IMP-001F: slutmätning, full regression och releaseberedskap; beroende E. Slutför kvarstående DEV-012B/C liveacceptans och regression på optimerad version före produktionsgodkännande. F2 avvaktar CHANGE-001G och ny releasekandidat; tidigare F1 PASS kvar som historisk evidens. Release/deploy/Modal kräver separat beslut.

## IMP-002 – Effektivare CI
Ägarbeslut 2026-12-07: påbörja efter F1 PASS och merge av PR #29, utan att avskriva F2/DEV-012 liveacceptans. Se [mätbaslinje, avgränsning och done-kriterier](imp-002-ci-optimization.md).
- IMP-002A: faktisk baslinje, konservativ observationsklassificering och tester, alla befintliga grindar kvar. Beroende IMP-001E + verifierad F1-handoff.
- IMP-002B: säker fast CI och completion-evidens; beroende A.
- IMP-002C: verifierad villkorsstyrning och mindre dubbelarbete; beroende B.
- IMP-002D: verifierad beroende-/Docker-cache; beroende C.
- IMP-002E: mätning, full releasegrind och rollback; beroende D. Ägarbeslut 2026-12-07: förenklad slutgranskning med befintliga mät- och testresultat, statisk kontroll av oförändrade releasegrindar och dokumenterade risker/rollback. Inga nya mätserier eller experiment; inga sänkta live- eller releasekrav. Efter godkänd dokumentations-PR återgång till IMP-001F2/G0, med separat ägarauktorisering.

## CHANGE-001 – Versionshanterat modellbibliotek
Ägarbeslut 2026-12-07: prioritera detta före IMP-001F2. IMP-002 A–E mergade; grön CI-bas krävs före implementation. Tidigare F1-evidens historisk teknisk referens, F2/DEV-012 fortsatt blockerade till ny samordnad kandidat. Se [förändringsplan](change-001-model-library.md). Ett steg per prompt. Ingen produktionsrensning, release, deployment eller compute utan separat beslut.

### CHANGE-001A – Plan och kontrakt
- Beroende: IMP-002E.
- Leverans och done: Ägarbeslut, aktuell källbas, krav/UX, datamodell, MCP, risker, acceptans, beroenden, säker cutover. Dokumentreview och spårbarhetskontroll; ingen kod eller liveåtgärd.

### CHANGE-001B – Datamodell, versioner och storage
- Beroende: CHANGE-001A.
- Leverans och done: Append-only migration 009+, ren model/version-domän, FK/RLS/rollbindning, transaktionell versionsallokering, repo/storage, queue/dispatch/cancel/recovery/GC/kvoter uppdateras samordnat. Fresh DB, prefix-upgrade, explicit offline-reset på disponibel CI, samtidighet, hashes, isolering, idempotens och retention AC-012/016/017. Vid behov endast temporär intern testadapter för grönt bygge, ingen långsiktig v1-kompatibilitet.

B delas i två verifierbara implementationer utan separat release mellan dem:
- CHANGE-001B1 (första PR): migration 009 med fail-closed legacy-domän, logical model/version FK, atomisk v1 + intern versionsupload, version_id för jobs och oförändrad artifact-proveniens. Bevara tillfälligt v1 yttre kontrakt för befintliga regressionsprov. Verklig PostgreSQL/CI och fem rollprofiler, cross-owner, samtidiga versionsnummer, exakt hash/bytes, idempotens. Ingen drift eller reset.
- CHANGE-001B2: slutför B med explicit version-/modellradering (inkl last-version), manual retention, full quota-projektion, borttagning av tillfälligt displaynamn/övergångsmetadata där möjligt, avgränsad offline-reset/backup/restore-repetition på disponibla DB/volymer. AC-012/016/017 fullt. B markeras COMPLETE först efter båda delarnas verifiering.

### CHANGE-001C – MCP v2
- Beroende: CHANGE-001B.
- Leverans och done: Renodlade create/upload/list/get/delete-verktyg, versionId i queue/source/download, model/version/job-filter, kvot och scopes. Verklig MCP/DB/HTTP, cross-owner, retry/hash, AC-013 samt gamla AC-004/005/008/011. Ingen ändring i Modellbyggarens repo.

C genomförs i två verifierbara delsteg, utan mellanrelease:
- C1: modelId logisk modell, versionId immutable original, nya create/list/get/rename/upload/list/get/source/delete-verktyg, explicit versionId i köanrop och jobbsvar. Ägarsökning och paginering, befintliga scopes och kostnadsgrindar. Faktiska MCP/HTTP/DB/worker-testfall, två versioner med separata jobb. Ingen automatisk generering.
- C2: komplett modell-/version-/jobb-/artefaktproveniens, filtrering, slutligt version/artifact-downloadkind, URL och signerad capability v2 (gamla länkar avvisas), kontrakts- och regressionsverifiering. Befintlig interna portalbrygga får finnas till D/E endast för testbara delsteg; ingen v1-kompatibilitet eller mellanrelease. Avveckla redundant versionnamn när portalens versionmetadata konverterats. C COMPLETE först efter C2.

### CHANGE-001D – Visuellt modellbibliotek
- Beroende: CHANGE-001C.
- Leverans och done: Serverrenderad Models-startsida, kort/lista, bounded server-side search/sort/pagination, metadata och aktivitet, separata Jobs/Settings/Modal, upload första version via verifierad inputväg. Placeholder tills preview klar. Browser/DB/UX-test, AC-014.

### CHANGE-001E – Versionsdetalj och filhistorik
- Beroende: CHANGE-001D.
- Leverans och done: Versionsväljare, senaste användbara fil per kategori inom version, jobbgrupperad historik, upload ny version, versionsbundna renderingsformulär och säkra status/empty/error. Cost/delete-confirmation, CSP/CSRF. Testa två versioner med samma filnamn och misslyckat senaste jobb, AC-014.

### CHANGE-001F – Filvisning och lagrings-UX
- Beroende: CHANGE-001E.
- Leverans och done: Verifierad cookie-baserad PNG/PDF inline, bounded escaped CSV/JSON/MPD-view och download, exakt login-resume, säker CSP/cache/rate limits. Synlig version-/modellkvot, bekräftad delete, orphan-GC kvar; retention implementerad i B, ingen TTL. AC-015/016 och verklig WebKit.

### CHANGE-001G – Teknisk acceptans och releaseunderlag
- Beroende: CHANGE-001F.
- Leverans och done: Full CI på exakt kandidat: renderer/Compose/MCP/PostgreSQL/WebKit, source/scan, isolerad reset/restore, mobil/tangentbord/mörkt läge, kontrakt/docs/README/installation/operations och F2-testplan avstämda, AC-012–017 och gamla relevanta gates. Ingen live-release, deployment, dataradering eller Modal. Efter merge återuppta F2/G0.

### CHANGE-001H – Automatic legacy reset
- Beroende: CHANGE-001G. Ägarbeslut: gamla LEGO-modelldata behöver inte bevaras; förenkla deployment med opt-in 1, default 0. Ingen verklig produktionsreset i PR.
- Done: exakt 001–008→009, atomic reset/migrate, oförändrade migrationschecksums, active/uncertain/other-client/rollgrindar, bevarad auth/settings/Modal, normal GC, upprepad deploy bevarar v2. Faktisk PostgreSQL/Compose och regressions-CI. Efter merge ny release och separat operatörskontroll.

## Efter MVP (separata beslut)
Blender fotorealism, avancerade monteringspilar/ghosting, interaktiv HTML, multi-view/GLB. LEGO Modellbyggarens interna byggplan och MPD STEP-export utvecklas i dess eget repo. Inga nya tjänster innan faktisk nytta eller blockerare.

## CHANGE-002 – Bygginstruktionernas kvalitet
Teknisk DEV-013C liveevidens dokumenterad separat. [Plan A–E](change-002-instruction-quality.md) för presentationsförbättring: A baslinje och kontrakt, B framhävning/sikt, C gruppering, D layout/inventory, E regression. Ingen ändring av original/manifest/expanderade steg. Plan pending CI. IMP-001F/DEV-012 kvar som ordinarie prioritet; inga sänkta livegates. Vid ägarens val av PDF-spåret är A nästa separata steg.

### CHANGE-002-SECURITY-REPAIR-01
PR #52 blockerad av två nyrapporterade HIGH-CVE:er i låsta Ubuntu-paket. Se [reparationsunderlag](change-002-security-repair.md). Uppdaterad låst snapshot och explicita korrigerade paketversioner, full build/scan och därefter granskning av faktiskt source/notice-delta före uppdaterad baseline. Behåll alla grindar. Inte COMPLETE; CHANGE-002A väntar. Ingen release eller Modal.

## IMP-003 – Förenklad bygg- och releaseprocess (prioriterad före CHANGE-002)
Ägarbeslut 2026-12-09: förenkla experimentprojektet. IMP-003A/B ersätter den datumlåsta snapshotreparationen och avvecklar den specialbyggda automatiska källkods-/licensgrinden. Faktiska tredjepartslicenser, notices i distribuerade komponenter och tidigare publicerade källassets bevaras; ägaren måste manuellt säkerställa tillämpliga distributionsvillkor inklusive motsvarande källåtkomst innan publik release. Ingen ny release eller deploy i denna PR.
Se [IMP-003-plan](imp-003-build-simplification.md). A/B/C-kandidat: verkliga funktionella worker/Compose/referensprov PASS, weekly security PASS (publicerad v0.5.18 har 7 HIGH), worker stoppades av historisk +/-1 MiB storleksgrind. D avvecklar strikt historisk bytejämförelse, bevarar storleks- och strukturgränser. Ny full CI pending; se detaljerad IMP-003-evidens. CHANGE-002-SECURITY-REPAIR-01:s snapshotkandidat ersatt; historiskt scan-fel bevarat. IMP-001F/DEV-012 kvar.

### IMP-003E – slutlig förenkling
A–D PASS på verifierad tidigare kandidat 3b5f250. IMP-003E (ägarbeslut 2026-12-09): endast tre aktiva workflows: CI (service och production parallellt, en rendererbuild), Release verified images (publicerad tag, service-test och färskt produktionsbygge/test/publicering av exakt samma image-ID) och Weekly published-image security (måndag 06:23 UTC eller manuell publicerad tag). Trivy/npm audit körs endast i säkerhetsflödet, inte i PR/main/release. HIGH/CRITICAL eller scannerfel ger failed security-run men stoppar inte en ny release; ägaren bedömer fynd och initierar uppdatering. Nya releaser kan innehålla ännu oupptäckta sårbarheter fram till nästa skanning; manuell scan efter release är möjlig. Inga historiska storleks-/paket-/lagergrindar, referensbyggen eller egen CI-reuse/classifier/cache-probe. Behåll funktionell kompakt index-/parserverifiering, input- och artefakthashar, runtimegränser, nonroot, isolering, OAuth, migrering, backup/restore, WebKit och Compose. Releasekontrakt 4 kräver inte securityReportSha256; äldre manifest läses av ny kod. Testade image-ID och remote manifest/config digest, ägar-/tag-/no-overwrite-grindar, versionsbundet manifest och manuell licensuppfyllelse bevaras. Tidigare IMP-001/002/003A-D-evidens är historisk där den ersatts av detta beslut.
E tekniskt COMPLETE: konsoliderad CI 48364855220, service och production PASS på 24fe7aa (4m23s, varm cache). Se [slutverifiering](imp-003-build-simplification.md). CHANGE-002A efter merge av PR #52; befintliga livegrindar och separat releasebeslut kvar. Ingen faktisk publicering eller ny Modal-körning.

CHANGE-002A: [baslinje och presentationskontrakt](change-002a-presentation-baseline.md) COMPLETE efter full CI 48368293805 och faktisk PDF/PNG-integritet samt visuell review av samtliga 14 sidor. 14 delar, 10 events, 17 unika renders, kall 5.166 s / varm 0.353 s. B nästa efter merge av PR #53; ingen B-implementation ännu.

CHANGE-002B: [placeringsguider](change-002b-placement-guides.md) reviderade till riktiga nya färger och grå tidigare delar, orange endast reserv. Ny verklig CI och visuell review återstår. CHANGE-002C väntar.

CHANGE-002B-REV1 (owner decision): test custom LDraw EDGE on new physical refs in the existing production LDView image; preserve VALUE and all material attributes, compare actual PNGs with and without edges. Existing PDF stays unchanged until feasibility and visual acceptance. See [REV1 experiment](change-002b-rev1-edge-colour.md). REV2 implementation and REV3 regression only after REV1 review; no release/deploy/Modal.

CHANGE-002B-REV1 COMPLETE (feasibility only): CI 48388943982 service/production PASS, verified 56 PNG hashes, independent RGB comparisons and actual visual review of all eight cases. Proceed to REV2 using trusted temporary colour definitions and explicit LDView edges; assess line legibility at actual PDF size. B remains IN_PROGRESS; no release/deploy/Modal.

CHANGE-002B-REV2: single-view PDF implementation, magenta EDGE with EdgeThickness=2 candidate, one optional same-view render per partial event; normal image fallback, preserved original, BOM, icons and limits. [REV2 evidence](change-002b-rev2-single-view.md). Real PDF, styles and full CI pending; no merge or release.

CHANGE-002B-REV2 COMPLETE: full CI 48391209433 PASS on a38c502, 14 A4 pages independently rendered/reviewed, PDF/warm and 22 render plus 4 style PNG hashes verified, image placement counts verified. Retain magenta/EdgeThickness=2. Actual measurements 22 unique renders/41 requests, 7.225 s cold / 0.518 s warm, 1066322 PDF bytes. Next REV3 final regression and current-state documentation reconciliation before B COMPLETE. C waits; no release/deploy/Modal.

CHANGE-002B-REV3: exact DEV-013C borg-100 fixture, offline production LDView/PDF, 100 parts/47 events/50 A4 pages, independent step/icon/BOM and embedded model-image verification, warm determinism and all partial events accounted for. Current README/FR-005/ADR-002/renderer docs reconciled with owner decision. No production code change; magenta/EdgeThickness=2 retained. [REV3 evidence](change-002b-rev3-regression.md). Full CI and visual review pending before B COMPLETE. C waits; no release/deploy/Modal.

CHANGE-002B-REV3 and CHANGE-002B COMPLETE: full CI 48395144409 PASS on 7b52118, exact DEV-013C borg-100 source verified independently, 63 render hashes, 47 embedded model images pixel-exact, all 50 A4 pages visually reviewed, 42/42 partial events have marker response and no fallback. Prescribed view still occludes some wall geometry, especially p.43; no universal visibility guarantee. Retain magenta/EdgeThickness=2, production code unchanged in REV3. Next C after merge of PR #54 and green latest checks; no release/deploy/Modal.

CHANGE-002B-CLEANUP (owner decision, before C): remove historical REV1 experiment and alternative style renders; retain six actual selected-style black/transparent/metallic renders, full small/borg PDF and image-pixel checks, warm determinism and all worker/service/Compose gates. No page preview rasterization or contact sheets. Drop duplicate warm PDFs after byte comparison and successful test-only cached PNGs after all checks; retain PDFs, CLI output, representative PNGs, logs/reports and failure diagnostics. [Cleanup](change-002b-cleanup.md), CI and measured reduction pending. No production code change or release.

CHANGE-002B-CLEANUP COMPLETE: full CI 48401685908 PASS on 52433bc; actual production artifact 20,768,987→4,899,381 bytes (-76.4%), test step 265.9→227.9 s (-14.3%, individual runs). All 7 retained PDFs unchanged in page content (4 byte-identical; 3 CLI/dispatcher identical page pixels/text with different internal ReportLab image-object names), 16 PNGs byte-identical, 85 small/borg render records identical, 3 selected material cases PASS, all prior functional gates retained. See [final verification](change-002b-cleanup.md). Next C after merge PR #55, latest green checks. No release/deploy/Modal.

CHANGE-002C implementation: exact recursive local event equivalence, stable original instance group references on installation icons, explicit total build copies with per-copy steps, original parent events and parser manifest/BOM unchanged. Target borg 34 pages/31 displayed events covering 47 originals; small fixture 12 pages/8 displayed events covering 10 originals. Existing offline CI regression adapted, no new visual preview artifacts. [Grouping](change-002c-grouping.md). CI/PDF review pending; no release/deploy/Modal.

CHANGE-002C COMPLETE on a186061/CI 48405172765: actual borg 50→34 pages, 47 original events covered by 31 presented events, 100 parts/BOM unchanged; small 14→12 pages, 10→8 presented, 14 parts unchanged. All 46 retained pages' image placements/hashes unchanged, all 85 render records unchanged; full CI and actual PDF review PASS. Borg render requests 150→104, unique 63 unchanged; cold 27.772→28.607 s, warm 1.662→1.384 s, PDF 2414118→2398396 bytes. Nested equivalence tests PASS (no separate real nested PDF fixture). Next D after merge PR #56: compact layout and clearer build quantity. See [final verification](change-002c-grouping.md). No release/deploy/Modal.

CHANGE-002D implementation: deterministic A4 compact pairing for consecutive same-instance one-group physical-part steps (<=18 cumulative parts, <=4 additions, short name, no mount/multi-chunk), 350x280 pt assembly image per compact panel, existing full image for other steps, prominent copy total and row-major two-column inventory 12 entries/page. Page budget checked against exact plan before rendering; no new renderer work or dependencies. Target borg 34→24, small 12→9, basic 7→5, repeated 8→6. Existing actual PDF checks adapted to independent panel and image-placement oracle, no preview artifacts. [Layout](change-002d-compact-layout.md). CI/PDF review pending; no release/deploy/Modal.

CHANGE-002D COMPLETE on a081d28/CI 48452941258: actual 24-page borg (-29.4% vs C; -52% vs B), 9-page small, 5-page basic, 6-page repeated. Seven PDFs/60 pages checked; 44 distinct pages visually reviewed, duplicate CLI/dispatcher pages pixel/text identical. All 184 ordered embedded image placements, 85 render records and 16 PNGs unchanged in pixel/hash content. Original coverage, quantities, mount IDs and BOM preserved. Long-name unit/font geometry PASS (no real maximum-length library PDF); separate nested real fixture and synthetic maximum layout stress may be included in E. No material rendering-time change proven; actual measurements in [final verification](change-002d-compact-layout.md). Next E after merge PR #57 and latest green checks. No release/deploy/Modal.

CHANGE-002D2 (owner request before E): frame new-part area with vector border, default Swedish PDF via small internal sv/en catalogue, clearer local step number, trusted official English LDConfig name and numeric code, LDraw part identifier without .dat retaining suffix, explicit Delmodell ID on mount icons. Same page plan, image placement, grouping, physical BOM/manifest and render requests; no external language option or dependency. Existing real PDF tests adapted with independent English colour and Swedish part/mount/quantity oracle, bounded text unit tests. [D2](change-002d2-swedish-instructions.md). CI/PDF review pending; no release/deploy/Modal.

CHANGE-002D2 COMPLETE on 99614f7/CI 48458741410: actual Swedish PDFs with official English LDConfig names, framed parts boxes, prominent local step numbers, suffix-preserving IDs and mount references. Seven PDFs/60 pages checked; 44 distinct pages visually reviewed, 16 duplicate CLI/dispatcher pages pixel/text identical. All 184 ordered image placements pixel- and position-identical vs D, 85 render records and 16 PNGs unchanged. Same 24/9/5/6 page counts, original BOM/event coverage. Actual borg 2390692→2394652 bytes, 104 requests/63 unique, cold 45.101→45.247 s. Long-name unit tests PASS; extreme real PDF/nested stress remain for E. Minor singular wording and reserved frame space noted, no blocking issue. See [final verification](change-002d2-swedish-instructions.md). Next E after merge of PR #58 and latest green checks. No release/deploy/Modal.

CHANGE-002D2 REV2 (owner request on same PR #58 before merge): simplify labels to bold quantity + LDraw identifier + official English colour (numeric fallback/ambiguous only), remove redundant step subtitle, retain copy total and explicit (k/n) only for multi-chunk, size frames from actual label rows. Same images/placements/page plan, original event and BOM semantics. Reopen D2, previous verified CI 48458741410 is historical; revised real PDF oracles verify complete item tuples and exact headers. Full CI and actual PDF review pending before E.

CHANGE-002D2 REV2 COMPLETE on e9e2dbe/CI 48463126280. Seven actual PDFs/60 pages checked, 44 distinct pages visually reviewed and 16 duplicate CLI/dispatcher pages pixel/text identical. All 184 image placements pixel/position-identical vs previous D2, 85 render records and 16 PNGs unchanged. 67 fitted frames: compact 197→117 pt, full 248→151 pt, 110 bold item quantities verified. Exact headers, continuation indicator only for split steps, simplified English colour/part labels, mount IDs and physical BOM PASS; same 24/9/5/6 pages. Long-name unit checks PASS; extreme real PDF/nested stress remain for E. See [REV2 verification](change-002d2-swedish-instructions.md). Next E after owner merge PR #58 and latest green checks. No release/deploy/Modal.

CHANGE-002D3 (owner request before E, merged D2 REV2): PDF-only consecutive numbers 1..len(shown), same number on all continuation chunks, no Step/Main model prefix, discreet stable subassembly reference at top right, prominent total copies unchanged. Cover counts presented events, not expanded events. Preserve D2 page plan, labels, frame/image geometry and all renderer/BOM contracts. Independent actual PDF header and cover oracles for borg (31), small (8 with repeated 2 for split step), basic (5) and repeated (6), previous pixel, original event and BOM checks retained. [D3](change-002d3-global-step-numbering.md). CI/PDF review pending; no release/deploy/Modal.

CHANGE-002D3 first implementation CI 48478559982 PASS; seven actual PDFs/60 pages checked, 67 step headings/frames, all 184 ordered images pixel/position-identical vs main, 85 render records and physical BOM unchanged. Visual review found insufficient gap between lower compact numeral and divider. Same-PR six-point compact heading baseline correction plus independent actual Poppler word-bound check; D3 remains IN_PROGRESS pending new CI and PDF review. See [D3 evidence](change-002d3-global-step-numbering.md).

CHANGE-002D3 COMPLETE on ab0f575/CI 48480201146: corrected PDF margin 6.46 pt on all 21 two-panel pages (min 5 pt), 94 header spans shifted precisely 6 pt, no changes outside header regions vs first D3; 39 other pages pixel-identical. Seven PDFs/60 pages checked, all 67 headings/frames and 184 ordered image placements verified against baseline, 85 render records, 16 PNGs and three physical BOM CSVs unchanged. Exact 31/8/5/6 step counts and 24/9/5/6 page counts, original event coverage and physical BOM intact. See [final verification](change-002d3-global-step-numbering.md). Next E after owner merge PR #59 and latest green checks. No release/deploy/Modal.

CHANGE-002D3 REV2 (owner request before merge of PR #59): suppress routine all-new and successful magenta-edge captions in both panel layouts; retain both exceptional fallback warnings and all internal marker statuses. Preserve image/frame geometry, numbering, page plan, source and physical BOM. Actual PDF regressions assert absence of routine captions; adapter tests exercise drawn warnings and silent success. Prior verification is historical; D3 reopened pending new CI and actual PDF review before E.

CHANGE-002D3 REV2 COMPLETE on 29ebad9/CI 48482139732. Seven actual PDFs/60 pages checked: exactly 67 routine captions removed, all remaining text spans identical, pixel changes confined to removed captions on 46 pages, 14 other pages pixel-identical. All 184 images/placements, 67 frames, 85 render records, 16 PNGs and three physical BOM CSVs unchanged. 6.46 pt margin on all 21 two-panel pages; sequence and cover counts unchanged. Both fallback warnings verified by unit/adapter PDF drawing tests with fake raster, not triggered in normal real LDView fixtures. See [REV2 verification](change-002d3-global-step-numbering.md). Next E after owner merge PR #59 and latest green checks. No release/deploy/Modal.

CHANGE-002E (integrated offline acceptance after merged PR #59): no runtime changes. Existing full CI retained; bounded real nested/repeated/mixed-colour, five-chunk and two-inventory-page fixture, controlled actual LDView-image fallback PDF and page budget/warm checks. [Acceptance plan and evidence](change-002e-offline-acceptance.md). Full CI, actual PDF review, A/borg comparison and rollback assessment pending. No release/deploy/Modal.

CHANGE-002E COMPLETE on a4e4e2e/CI 48490509187. Eight actual PDFs/76 pages, 60 distinct pages visually reviewed, 16 duplicate worker/dispatcher pages pixel/text identical. All 60 prior-main pages pixel-identical in independent Poppler; all 184 prior image placements, 85 render records, 16 PNG and 3 BOM CSV unchanged. New nested fixture 23 parts/15 original/11 presented events, 16 pages, 14 BOM groups, 15 embedded images verified, both controlled fallback paths (6 injections with real original images), warm byte identity and pre-render page budget PASS. A small 14→9 pages with +14.8% PDF bytes and +5 unique renders; borg B 50→24 pages and 150→104 requests, same unique renders. All existing offline gates PASS; documented remaining visibility, maximum-name, print/physical/Studio/live limitations and rollback. [Final acceptance](change-002e-offline-acceptance.md). CHANGE-002 complete offline. Owner merge PR #60 after latest green checks; separate owner decision for release/live DEV-012B/C and IMP-001F, refresh live PDF expectations first. No release/deploy/Modal.

CHANGE-003 – Subassembly callouts (owner requested before live acceptance). Conservative leaf callout <=6 physical parts, <=3 local steps, one fitting physical part group per step; only immediately preceding full representative sequence and one unique single-group mount, exact parent-copy accounting. Local numbering separate from global, cover global count, same existing renders/order; existing fallback warnings. Update basic and nested regression, add actual three-step repeated callout and separate-layout comparison, preserve prior small/repeated/borg gates. [CHANGE-003](change-003-subassembly-callouts.md). IN_PROGRESS pending full CI/actual PDF review. No release/deploy/Modal.

CHANGE-003 COMPLETE on b9b7fd2/CI 48541290742. Nine actual PDFs/75 pages, 22 changed/new distinct fixture pages visually reviewed and 39 prior distinct pages verified pixel-identical; 14 duplicate worker/dispatcher pages pixel-identical to core. All 246 placements, 74 frames and 6 callout pages geometry checked; five existing parent images pixel/position-identical, only five redundant mount icon placements removed. 134 prior render records, 16 PNG and 3 BOM CSV identical. Basic 5→4, nested 16→14, new repeated three-step fixture 6→4, no extra rendering requests. Exact local/global numbering, copy accounting, nested mounts, ROTSTEP, controlled actual PDF fallback and warm/budget gates PASS. [Final acceptance](change-003-subassembly-callouts.md). Existing limits and separate live gates documented. Owner merge PR #61 after green checks; separate release/live decision. No release/deploy/Modal.

CHANGE-004 – Sammansatta hjul och undertillmontering (ägaren accepterar att komplett hjul räknas som en del). Avgränsad PDF-only förbättring av 4624c01 markering och deloberoende understegs-vinkel, oförändrad originalfil, BOM, steg, ordinarie rendering, API och resurspolicy. Regression med racer och tidigare fixtures. [CHANGE-004](change-004-wheel-presentation.md). IN_PROGRESS, full CI och faktisk PDF-granskning återstår. Ingen release, deploy eller Modal.

CHANGE-004 REV2: ersätt delnummerspecialfallet med begränsad geometriheuristik för alla deltyper; explicit ROTSTEP inklusive default/END bevaras. Actual LDraw multi-part regression och PDF, bibehållen hjulmarkering. Samma PR #62; IN_PROGRESS.

CHANGE-004 REV3 (ägarbeslut): generalisera kameravalet till uppskattad synlighet för alla nya delar, tio fasta vinklar, prioritet worst-part/mean och lokal vykontinuitet. REV2 full CI 48717518426 PASS; REV3 ersätter undersidesregeln och kräver ny full CI och visuell granskning av racer, bak-/sid-/ovan-/undertillscenarier samt tidigare PDF-regressioner. Ingen extra runtime-rendering. Samma PR #62; IN_PROGRESS.

CHANGE-004 REV3 visuell justering: första fulla CI 48719263050 PASS på 0e42fa7; verklig racer-PDF visade att rak ovanifrånvy stannade kvar även vid cockpitmontering (höjd svår att uppfatta). Välj snedvy när inom samma 10/12 pp tolerans från globalt bäst, därefter lokal kontinuitet, ingen kedjning. Rak vy kvar om materiell synlighetsvinst. Ny full CI och PDF-review krävs; IN_PROGRESS.

CHANGE-004 REV3 – ägarjustering av kamerakandidater: föregående CI 48720272434 PASS på de8df51. Ersätt ±90° med fyra azimuter vardera vid ±65°, totalt 16 snedvyer vid ±30°/±65°. Förenkla urvalet till tidigare 10/12 pp kontinuitetstolerans mot globalt bästa; behåll samma budgetar, explicita ROTSTEP, hjulmarkering och renderingsanrop. 60 % fler geometriska kandidater per full jämförelse, budget räknas dynamiskt och ofullständig bedömning ger default. Ny full CI och visuell PDF-granskning krävs. Samma PR #62, IN_PROGRESS.

REV3 16-view verification: CI 48721524051 failed one of 55 core unit tests before PDF rendering. The synthetic recess was open below, so -65° correctly scored 1.0 versus +65° 0.791275. Add a floor to the above-only test and retain an independent open-bottom check; with floor +65° scores 0.791275 and underside 0.0, default 0.0. Reproduced using isolated geometry math (not real renderer). Test-only repair; runtime unchanged. Full CI and actual PDF review still required; IN_PROGRESS.

CHANGE-004 REV3 COMPLETE offline: verified fb1d51a / CI 48722323380 success, 55 core and 13 worker unit tests, 16 actual PDFs/99 pages (81 unique visually reviewed, 18 identical), 308 image placements checked; all six direction cases, four tilt bands, explicit ROTSTEP, whole-wheel highlighting (7854/6164 additional marker pixels), 9-part BOM and render request count preserved. Actual racer PDF 6 pages. [Final acceptance](change-004-wheel-presentation.md). Owner merge PR #62 after green checks; separate owner decision for release and IMP-001F live acceptance. No release/deploy/Modal.

CHANGE-005 – Remove separate generation cost confirmation and simplify MCP visual inspection by completed jobId. Reuse existing verified image-content path; keep all admission, resource, auth and destructive-action controls. No migrations or renderer modifications. [Change and verification](change-005-render-mcp.md). IN_PROGRESS pending required CI; no release/deploy/paid invocation.
