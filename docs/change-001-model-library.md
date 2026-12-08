# CHANGE-001 – Versionshanterat modellbibliotek

Status: beslutad målbild, A planering. Ägarbeslut 2026-12-07: modellcentrerad portal, linjär versionshistorik, exakt versionsbundna resultat. Breaking modell-/MCP-kontrakt accepteras, gamla data får rensas vid senare kontrollerad cutover. Prioritera före F2. Bevara auth, allowlist, inställningar, Modal, renderer, CI/release/säkerhet. Bas main f25c3a5a32701c43192fd58a614d6b9ae1114341, tree 861d49077466d7be718154480982291c83db32de, PR #40 mergad. PR #40 service 47895985933/146898548125 avbröts under WebKit apt-install efter ca 20 min; riktad retry begärd, senaste conclusion startup_failure. Övriga fyra PASS. Main CI pågår; före implementation krävs faktisk grön bas/plan-PR. Ingen implementation eller faktisk rensning i A.

## Nuläge
Granskat auth/server.ts (/portal har tre oberoende UUID-sorterade listor), auth/web-ui.ts (serverrenderad HTML och hashad CSS), repositories.ts, files/transfer.ts, files/routes.ts, jobs/lifecycle.ts, app.ts, migrations.ts, migrations 001–008, ops/volume.ts och browser-forms.mjs. Dagens modelId är immutable uppladdning. DB har FK owner/model/hash och owner/job, forced RLS, privata SHA-256-filer, 100 uppladdningar och 128/256/384 MiB, global default 2 GiB + 256 MiB ledig reserv, 90/30-dagarsretention, owner/storage locks, idempotency och terminal recovery. Filroute använder attachment. Ingen ny renderer, CAD-editor, AI, automatisk byggsekvens, geometrisk diff, branches/merges, namnmatchning, permanent publik delning, frontendplattform eller tjänst.

## Informationsmodell
```mermaid
erDiagram
  MODELS ||--|{ MODEL_VERSIONS : has
  MODEL_VERSIONS ||--o{ JOBS : source_of
  JOBS ||--o{ ARTIFACTS : produces
  MODELS {
    uuid id PK
    uuid owner_id
    string name
    string description
    int next_version_number
  }
  MODEL_VERSIONS {
    uuid id PK
    uuid owner_id
    uuid model_id FK
    int version_number
    string source_sha256
    int source_bytes
    string comment
    timestamp created_at
  }
  JOBS {
    uuid id PK
    uuid owner_id
    uuid version_id FK
    string source_sha256
    string kind
    json options
    string status
  }
  ARTIFACTS {
    uuid id PK
    uuid owner_id
    uuid job_id FK
    string file_name
    string sha256
  }
```
Modell har bestående UUID, ägare, namn, valfri beskrivning, created/updated, nästa versionsnummer. Namn får vara lika och ändras utan att versioner flyttas. Serverallokerat nummer under ägarlås, unik owner/model/number, latest=högsta ej raderade version; nummer aldrig återanvänds. Ingen mutable latest-pekare som kan divergera. Version har nytt UUID, exakt oförändrat original, hash/bytes, valideringssammanfattning, skapad tid och valfri kommentar; begränsade escaped strängar. Samma bytes får explicit ny version, fysisk dedup per ägare som idag; ingen implicit koppling. Skapa modell+v1 atomiskt efter preflight/quota, ingen tom modell vid misslyckad upload. Ingen särskild upload-idempotens lovas i A; explicit retry kan skapa ny version, kontrollera versionslista. Jobb-idempotens oförändrad.

Jobb FK(owner_id,version_id,source_sha256), version FK(owner_id,model_id), artifact FK(owner_id,job_id). Exakt originalhash kontrolleras före dispatch/publication; kind/options, release/account/proveniens och nuvarande statusmaskin kvar. Latest file=lagrad publicerad fil från completed jobb inom vald version, deterministisk createdAt,id tie-break. Misslyckat/queued jobb ersätter inte fungerande fil. Skilj helmodell model.png från step.png. Filer från olika jobb inom samma version märks med jobb/datum/options; inte som ett enda bundle. Historik grupperar per jobb. Ingen fallback från annan version utan explicit val och tydlig etikett.

Retention manual; ingen åldersbaserad auto-delete av original/resultat, ingen pin/TTL-konfiguration. Radera artefakt, version eller modell explicit; sista version kräver delete-model. Queued/running/needs_recovery skyddar berörd version och hela modellens delete, atomiskt under owner-lock. Minimala receipts/tombstones för idempotency/no-replay; ta bort användarbytes, namn/kommentar/validation vid delete. Historisk status utan filer om relevant. Orphan/staging/recovery-GC kvar. Privata per-owner SHA-256-objekt, UID/mode, path/size/hash/no-follow, owner+global storage locks. Högst 100 levande versioner per ägare (tidigare 100 uppladdningar, därmed max 100 levande modeller), 128 MiB source och 256 MiB artifact logiska bytes, fysisk 384 MiB/ägare, global default 2 GiB inkl orphans/staging, reserv 256 MiB/inodes. Per-file/job-gränser, 1 aktivt jobb/ägare och 10 jobb/24h default konfigurerbart enligt 1–1000-regel. Visa logisk summa per modell/version; fysisk dedup per ägare, inte summerad per version. Tombstones/receipt metadata ingår i bounded list/operativ hantering, inga användarbytes. Vid kvotblock visa vad användaren kan radera, inga tysta evictions.

## UX – befintlig serverrenderad HTML/CSS
**Modellbibliotek:** Models | Jobs | Settings | Modal. Normal portal-login till Models, extern consent/download return bevaras. My models, Upload model, sökfält, recent activity/name, kort/lista, kompakt kvot. Server-side query över hela biblioteket, case-insensitive namn, bounded limit/cursor med stabil secondary ID. Modellkort namn, latest version, antal versioner/delar/steg, aktivitet/status och lagrad helmodell-PNG. Saknad bild i latest: neutral placeholder, aldrig äldre bild som ny eller auto-render. No results/ready/queued/running/completed/error/needs_recovery. Bounded lazy-load, ingen massiv parallell full-size-read.

**Modelldetalj:** breadcrumb, namn/beskrivning, latest default, version selector med explicit ID/nummer/datum/kommentar, upload new version. Originalmetadata, vald versions helmodellbild, latest files (PNG/PDF/CSV/JSON/original), status/datum/storlek, Open/Download och jobb-options. Not generated/unavailable tydligt. Generation history nyast först, per jobb, expanderbar details/summary utan JS. New rendering / New instructions använder valt versionId, cost checkbox, admission disabled. Rename/destructive actions separat Manage, tydlig confirmation. Efter latest delete visa senaste återstående version; sista version kräver delete whole model. Jobs-vy för pågående/fel/historik, navigera till exakt version. POST→303 till relevant intern detalj, no open redirect.

**Preview:** PNG/PDF inline endast efter session-owner, metadata, filtyp/storlek/hash och befintlig innehållsvalidering. PNG-kort endast lagrad model.png; ingen SVG/extern URL eller render. PDF top-level native viewer, download fallback. CSV tabell och JSON/MPD escaped text med tydligt displaytak (t.ex. 64 KiB och bounded rows), aldrig trunkera nedladdning. Fixed MIME, no-store/nosniff/noindex, CSP hash/no script/no unsafe-inline, ingen godtycklig filväg, strikt login-return lokal UUID-route. Inga kortlivade bearer-links i vanlig portal. Explicit signed download kind=version/artifact separat. Corrupt/unavailable ger säkert fel utan bytes, inte ny rendering. Bounded query/läsconcurrency. AC-014/015: Safari/WebKit, touch, desktop/tablet/phone, dark/light, keyboard, fokus, status inte enbart färg, inga horisontella överflöden.

## Inkompatibel uppgradering – ingen automatisk destruktion
Append-only migration 009+, migrations 001–008 och schema_history checksums får aldrig skrivas om. Ny migration stoppar tydligt på populated legacy model/job/artifact domain inklusive receipts före schemaändring, inte automatisk TRUNCATE. Fresh install hela prefixet. B tar fram explicit offline-reset-runbook/verktyg för dedikerad tjänst, testas på disponibel DB/volym; inga runtime-grants. Behåll lego_auth, lego_modal, settings, role_binding, schema_history, signing/encryption keys, allowlist/deployment config. Kontrollera FK/funktioner/index/policies/grants även shared/split roles. Ingen DROP SCHEMA/CASCADE på delade domäner eller down -v. Ingen gammal datakonvertering eller v1-adapter i drift. Gamla UUID-länkar/receipts får upphöra vid beslutad reset; gamla signed payload nekas; UUID återanvänds inte.

Cutover separat G0/G1-beslut efter G:
1. Identifiera exakt DB, volym och release/digests, kvot/inventory; ägaren godkänner exakt omfång disponibla data, auto-deploy av.
2. Admission/dispatch av, dränera eller explicit cancel, verifiera provider cleanup, ingen needs_recovery/okänd sandbox. Stopp om osäkert. Stoppa alla gamla runtimeprocesser, uteslut samtidiga writes.
3. Samhörande krypterad offline DB+privat volym+nyckelbackup; verifiera restore isolerat, rollbindning och restore-fence. Redovisa antal/hash utan credentials; kontrollerad DB-admin, inte app-runtime.
4. Explicit offline-reset endast model/job/artifact domain i dependency-order. Safe storage inventory, reference-aware orphan-GC/avgränsad rensning av gamla content-addressed filer efter DB-commit; ingen godtycklig rekursiv path eller hela volymen. Verifiera noll legacy metadata, inga refererade/okända filer tyst borttagna, auth/settings/Modal/roll/schema checksums oförändrade. Vid fel stoppa/återställ.
5. Ordinarie migrate och matchande API/dispatcher, admission/dispatch av. Verifiera auth, nya v2 ID, old IDs/signed links rejected, RLS/bytes/kvot/health utan compute. Reconnect MCP om tool cache behöver refresh; Modellbyggaren separat.
6. Rollback: stoppa nya processer, admission av, säker provider-cleanup, återställ exakt samhörande backup och gamla images/Compose/config med restore-fence. Ingen blandad schema/runtime eller replay. Ny data efter reset kan gå förlorad vid rollback; explicit backup/ägardialog. Ingen automatiserad release/deploy/reset från PR.

## Steg och verifiering
FR-019–025/NFR-008, ADR-021, v2 i interface-contract.md, AC-012–017 och traceability.
| Steg | Leverans | Beroende |
|---|---|---|
| CHANGE-001A | Plan och kontrakt | IMP-002E |
| CHANGE-001B | Datamodell, versioner och storage | CHANGE-001A |
| CHANGE-001C | MCP v2 | CHANGE-001B |
| CHANGE-001D | Visuellt modellbibliotek | CHANGE-001C |
| CHANGE-001E | Versionsdetalj och filhistorik | CHANGE-001D |
| CHANGE-001F | Filvisning och lagrings-UX | CHANGE-001E |
| CHANGE-001G | Teknisk acceptans och releaseunderlag | CHANGE-001F |

A dokumentreview, B–G full teknisk CI. G förnyar faktisk kandidat och F2-plan; gammal F1 PASS historiskt korrekt men inte tillräcklig för nya ändringar. F2/DEV-012 liveacceptans fortsatt blockerade efter A och återupptas först efter G. Kvarstående apt-variation hanteras med säker retry/repair vid faktisk timeout; inga försvagade WebKit-/source-/scan-grindar. Ingen paid run, release eller deployment nu.

Planreview: aktuell kod/migrationer och kontrakt granskade, nya krav/acceptans med stabila ID:n och spårbarhet till B–G, retention/version/owner/receipt/rollback, explicit reset och F2-handoff. Planreview är inte implementationstest. Ordinarie CI på plan-PR krävs innan merge; inga runtime- eller live-PASS påstås.

## CHANGE-001B1 – implementation under verifiering
Utgångspunkt mergad PR #41, main 14466467590e9a254215e9a154f3b2b00fb30d70, tree 56b8efb9a103ddd116c2ef98ce6f6b1083aa3e9d. Alla fem ordinarie fulla PR-kontroller PASS på samma tree: 47912852797, 47912853530, 47912852779, 47912852885, 47912852842. Main-körningar ej alla färdiga vid implementationens början. B1 är en avgränsad DB-/domängrund, inte full B. Migration 009 låser och verifierar tom v1-domän med FORCE RLS-skyddat ägarskap (tillfällig NO FORCE i samma exklusivt låsta transaktion, rollback återställer). Rename av immutable uppladdningstabell och jobb-FK-kolumn bevarar tidigare constraints/grants, ny logical models och owner/model/number FK+unikhet. Servern allokerar versionnummer under owner-lock, nya versions-ID, oförändrade originalbytes. Befintliga v1-verktyg/portal adresserar tillfälligt version-ID som modelId, intern uploadVersion tar logical modelId, extra logicalModelId/versionNumber. Temporärt version display name för v1; ska avvecklas i B2/C. B1 behåller v1 åldersretention och per-version delete som övergång (scrubbar även logisk modell när sista versionen försvinner). Ingen release mellan B1 och B2/C. B2 slutför manual retention, delete/kvoter, explicit offline-reset och restore-verifiering. Ingen ny dependency, renderer eller releasepolicy, ingen faktisk reset. Testar ny domän i verklig PostgreSQL, fem rollprofiler inkl migration stop/rollback, bevarad settings och gamla CI-regressioner. CI-resultat PENDING, inte PASS.

## CHANGE-001B1 – verifierad avslutning (2026-12-07)

B1 COMPLETE inom avgränsad scope. PR #42 head 239c54650afc6c16eab1b2f8cf7dc9349734a4b5; faktisk CI-merge 7c990b09901855fead02ea607eddb28e3a5b02df, exakt föräldrar 14466467590e9a254215e9a154f3b2b00fb30d70 och 239c54650afc6c16eab1b2f8cf7dc9349734a4b5; båda tree 6f223d194ba12e700ec05c4647777ffe425de366. Fem same-repository pull_request workflows attempt 1, alla steps och fem exakta FULL_EVIDENCE_V1-markörer success. Faktiska körningar (run/job):

| Workflow | Run | Job |
|---|---|---|
| LDView | [47924908046](https://github.com/erland/mcp-lego-renderer/actions/runs/47924908046) | 146997506804 |
| PDF | [47924908116](https://github.com/erland/mcp-lego-renderer/actions/runs/47924908116) | 146997507621 |
| Worker | [47924908153](https://github.com/erland/mcp-lego-renderer/actions/runs/47924908153) | 146997507144 |
| Service | [47924907821](https://github.com/erland/mcp-lego-renderer/actions/runs/47924907821) | 146997505806 |
| Release control | [47924907926](https://github.com/erland/mcp-lego-renderer/actions/runs/47924907926) | 146997506007 |

Verifierat faktiska jobbloggar, inte bara workflow-status. Service: FULL/missing_full_run; 66 tests/66 pass/0 fail i service-suite och separat verklig WebKit 1/1 PASS. Nytt CHANGE-001B1-test PASS: två modeller med samma namn får separata logical IDs, två samtidiga uploads ger v2/v3, ägar-/ID-isolering, originalbytes och hash oförändrade, cross-owner FK och fel hash avvisas, idempotency och artifact→job→version→model spårbarhet. Testet använder verklig PostgreSQL/privat filstorage och fixture-inspector för den specifika versionstesten; verklig preflight/rendering testas separat i ordinarie worker. Fem faktiska PostgreSQL-rollprofiler PASS (one, two, three, migration-shared, dispatch-migration-shared): befolkad legacy-domän avvisas under 009, migration history och FORCE RLS återställs, tom prefixupgrade bevarar settings och rollbindning. Migreringsidempotens, samtidiga migreringar och checksum-drift PASS. Ingen verklig produktionsdatabas berörd.

Worker: FULL, legacy FULL/unknown_or_unsupported_change, faktisk arkivfri renderer-regression PASS, 16 jobs/4 negativa/11 PNG/15 PDF-sidraster/2 CSV/12 JSON/12 manifests; kandidat 1021780516 bytes, referens 1159847830 bytes, sparade 138067314 bytes, 7/9 lager. Transfer 6/6 och dispatch/portal E2E 2/2 tests PASS. Verkliga produktionsimage-builds och Compose smoke, size guards, strict source och distribution notices PASS; scan NO_HIGH_CRITICAL_REPORTED för faktiskt skannade images, inte generell säkerhetsgaranti. Release-control A 22/22, B 30/30, C 22/22, Compose-kontrakt PASS. Release och CI-policy oförändrade.

Denna avslutningscommit ändrar endast status och dokumenterad evidens. B1 är verifierad på ovanstående implementationsträd; senaste PR-head behöver fortfarande gröna ordinarie checks innan merge. CHANGE-001B övergripande IN_PROGRESS. B2 återstår: explicit version-/modellradering (last-version-regel), manual retention, kvotprojektion, avgränsad offline-reset och restore-verifiering. Temporär v1-brygga/åldersretention kvar tills B2/C; ingen release, deploy, faktisk rensning eller Modal-körning auktoriserad. AC-012/016/017 fullt först efter B2 och sammanhängande verifiering. F2/DEV-012 liveacceptans och production_readiness fortsatt BLOCKED.

## CHANGE-001B2 – implementation under verifiering
Main f9b8f48d2d3799deffd1342e2ea38d9b48fe2b39, PR #42 merged; all five main workflows PASS (47937504102, 47937504151, 47937504152, 47937504205, 47937504228). Manual retention replaces age-based deletion; orphan GC remains. Internal deleteVersion rejects last live version, deleteLogicalModel atomically scrubs all versions/results and rejects active/uncertain jobs; v1 adapter remains until C. Immutable source/hash and no-replay receipts preserved. Owner-level logical and physical quota and internal per-model/version logical attribution; no new dependencies. Offline reset tool requires exact DB, explicit confirmation, role binding, final legacy 001–008 checksums, no peer connections, exclusive locks, no queued/running/needs_recovery. Only legacy models/jobs/artifacts are removed in a transaction; no filesystem deletion, schema modifications outside temporarily restored FORCE flags, credential changes or provider calls. No automatic reset on migration. Tests use disposable databases and existing Compose backup/restore; full B remains IN_PROGRESS pending actual CI and reset/restore evidence. Temporary v1 version name retained to avoid changing MCP/portal contract until C. No actual reset, release, deploy or Modal authorization.

B2 Compose acceptance extension: real 001–008 fixture DB and named volume, actual pg_dump/tar, independently restored legacy DB/volume and hash verification before explicit reset, migration refusal before reset, real offline CLI, 009 upgrade, old IDs unavailable, reference-aware GC, new v1 version and independent rollback copy still readable. Existing restore-fence/production Compose tests retained. No actual user data. Results pending CI.

## CHANGE-001B2 och B – verifierad avslutning (2026-12-08)
PR #43 merged, head d03b63405e452c81b0ee402b6777c11156376f0f; faktisk CI-merge dd937b89b2dd116284f3c4c4b655fb6f60ea910c, föräldrar f9b8f48d2d3799deffd1342e2ea38d9b48fe2b39 och head, tree 68ceeaa56a111f1792e7c0ba39bd025d333fa7f7 identisk med mergad main 85399cf56efea7ffff68ed40e0d6d163cb613fcd. Fem same-repo pull_request runs attempt 1, alla steps och exakta fullmarkörer PASS. [Worker 47939254230](https://github.com/erland/mcp-lego-renderer/actions/runs/47939254230) job 147048059939; [render 47939254378](https://github.com/erland/mcp-lego-renderer/actions/runs/47939254378) job 147048061563; [PDF 47939254538](https://github.com/erland/mcp-lego-renderer/actions/runs/47939254538) job 147048063500; [service 47939254248](https://github.com/erland/mcp-lego-renderer/actions/runs/47939254248) job 147048060134; [release control 47939254521](https://github.com/erland/mcp-lego-renderer/actions/runs/47939254521) job 147048063116. Faktiska loggar: service 67/67, 5 rollprofiler, B2 manual retention/last version/dedup/delete, atomisk rollback vid active/uncertain, gamla artifacts behålls och explicit delete PASS; verklig WebKit 1/1. Worker FULL, historisk ekvivalens PASS (16 jobb, 4 negativa, 11 PNG, 15 PDF-sidor, 2 CSV, 12 JSON, 12 manifests); transfer 6/6, dispatch 2/2; Compose seed PASS, restored PASS, RESET_CONFIRMATION_REQUIRED vid fel bekräftelse, verklig reset {status:ok,artifacts:1,jobs:1,models:1,filesystemChanged:false}, after-reset PASS, restored efter reset PASS. Test endast disponibla DB/volymer; backup och återställningskopians bytes och auth/settings/Modal bevarade. Strict source/notices PASS, NO_HIGH_CRITICAL_REPORTED, release control A22/B30/C22. B1+B2 COMPLETE för DB/lifecycle (AC-012/016/017 i detta scope); nya MCP och portal-acceptans återstår. Tillfällig intern brygga till C/D; inga livegrindar sänkta, inget verkligt reset/release/deploy/Modal. Main push-CI ännu pågående vid verifiering, exact same tree redan FULL PASS.

## CHANGE-001C1 – implementation under verifiering
B formellt avslutat på verifierat mergat träd från PR #43. C1 implementerar MCP modell/version CRUD och exakt versionId i köanrop, versionId i jobbsvar, logiska modeller (name/description/latest/count/activity), literal case-insensitive name search, recent/name sort med UUID tie-break, owner/filter-bunden cursor, versionnummer descending. 100 live versions per owner bounded query. Ursprungliga upload bytes, validation, cost, scopes, idempotency och delete guards återanvänds. V1 upload_model/get_model_source ersatta. Befintlig portal och intern v1-form används fortfarande av gamla interna tester. Tillfälligt kind=model i signerat download och /download/model/:id avser exakt versionId; inte stöd för gammal logisk modelId, full v2 capability/route och job/artifact group+version-filter/proveniens återstår C2. Inga schema-, releasepolicy- eller rendererändringar. Faktiska testfall för två versioner, MCP/HTTP owner/read-only, query/sort/pagination, rename, delete, två workerjobb och no-replay; CI PENDING. Ingen release, deployment, dataradering eller Modal.

## CHANGE-001C1 – verifierad avslutning (2026-12-08)

C1 COMPLETE inom planerat delsteg. Första servicekörning 47943064706 (job 147061309851) föll på gammal verktygsantalassertion i OAuth-testet (7 != 5). REPAIR d5d69a1 ersatte detta med exakt verktygsuppsättning, readOnly-annotationer och positiv/negativ versionsåtkomst via verklig OAuth-bearer. Endast testfil ändrad i REPAIR. Full omverifiering på PR #44 head d5d69a1de1e29f4d22751afc187629cade5ab5af, faktisk CI-merge 7b68502d92c84df54e9a26374efdec2a4e6db1ad, föräldrar 85399cf56efea7ffff68ed40e0d6d163cb613fcd och d5d69a1de1e29f4d22751afc187629cade5ab5af; identiskt tree d3f379e92980f369782c858acfe7a3e0469e78e1. Samtliga fem same-repository pull_request workflows attempt 1, alla steps och fem exakta FULL_EVIDENCE_V1-markörer PASS.

| Workflow | Run | Job |
|---|---|---|
| LDView | [47987409060](https://github.com/erland/mcp-lego-renderer/actions/runs/47987409060) | 147211117397 |
| PDF | [47987409073](https://github.com/erland/mcp-lego-renderer/actions/runs/47987409073) | 147211117483 |
| Worker | [47987409135](https://github.com/erland/mcp-lego-renderer/actions/runs/47987409135) | 147211119330 |
| Service | [47987409137](https://github.com/erland/mcp-lego-renderer/actions/runs/47987409137) | 147211117525 |
| Release control | [47987409100](https://github.com/erland/mcp-lego-renderer/actions/runs/47987409100) | 147211117370 |

Faktiska loggar granskade: service FULL/reuse=false, 67/67 tests, fem PostgreSQL-rollprofiler, verklig MCP SDK-transport, OAuth-bearer och ägarisolering PASS, separat verklig WebKit 1/1 PASS. Metadata-only OAuth-konfiguration exponerar exakt sju read-only-verktyg; skrivskydds- och ägargrindar kvar. Worker FULL, historisk rendererjämförelse FULL/PASS (16 jobs, 4 negativa, 11 PNG, 15 PDF-sidraster, 2 CSV, 12 JSON, 12 manifests). Faktisk C1 MCP logical model and immutable version lifecycle PASS inom transfer 7/7: create/append, modelId/ versionId-isolering, namn/description, kommentarer, sökning, sortering/paginering, exact source och ingen automatisk generering. Dispatch/portal E2E 2/2 PASS med två versioner och explicit versionId i köanrop, raderingsgrindar, idempotency och browser-form regression. Verklig lokal renderer/preflight, production image builds och Compose PASS, inklusive legacy seed/restored/reset/after-reset/restored, utan live Modal. Strict source/notices PASS, NO_HIGH_CRITICAL_REPORTED för skannade images, release-control A22/B30/C22 och Compose-kontrakt PASS.

C1 verifierad på ovanstående implementationsträd; avslutningscommit ändrar endast status och dokumenterad evidens/kontraktsstatus. Senaste PR-head behöver fortfarande gröna kontroller före merge. Parent CHANGE-001C kvar IN_PROGRESS: C2 slutför modell-/version-/jobb-/artefaktproveniens, filter, slutlig version/artifact download-route/kind och signerad capability v2 inklusive negativa gamla länkar. Tillfällig intern portalbrygga kvar enligt plan till D/E. AC-013 som helhet först efter C2. Ingen mellanrelease, faktisk reset, deploy eller Modal; F2/DEV-012/live och production_readiness fortsatt BLOCKED.

## CHANGE-001C2 – implementation under verifiering (2026-12-08)
PR #44 merged, main a7fa2aa2dd7f09702cea15b68ab4417359c43b2f, tree 4211c9305b011b2bb063f542508abdbb30c54aa3; final five PR checks success and all five main workflows success (47990009825, 47990009864, 47990009881, 47990009931, 47990010019). C1 evidence preserved. C2 exposes logical modelId, immutable versionId, versionNumber and original sourceSha256 in job responses (including existing idempotency receipts), list and artifact metadata/image/PDF; jobId and artifact id remain existing identities. Owner-scoped job filters modelId OR versionId, artifact filters jobId OR versionId; conflicting filters INVALID_INPUT, absent/foreign/deleted model/version NOT_FOUND; tombstone job receipts still readable by jobId and unfiltered or surviving logical-model history, no replay. UUID cursor pagination with existing bounded limits. Artifact metadata derives from owner/job/version/hash FK; no implicit latest selection. Private original route /download/version/:versionId (old /download/model removed), browser login-resume exact allowlist retained, signed kind=version/artifact, v2 payload and domain-separated HKDF v2, old valid v1 model and artifact signatures rejected; old kind=model rejected. Signed links retain 600-second TTL, owner/grant/hash binding, byte verification, revocation and no-store/no-referrer. Signed responses include version and model provenance, artifact jobId. No new dependencies, migration, renderer or CI-policy changes. Internal legacy modelId field remains strictly behind MCP boundary and old portal until D/E, no externally compatible v1 API. New real MCP/worker tests use two versions with overlapping filenames and same source digest, proving independent version identity and no cross-version substitution, filter pagination, wrong-owner/conflicting filters, exact provenance, delete/receipt invariants, old route rejection and signed HMAC version retirement. CI PENDING; C2 and parent C not COMPLETE before verified full CI. No release, deploy, production reset or Modal authorization.

## CHANGE-001C2 och C – verifierad avslutning (2026-12-08)

PR #45 är redan mergad enligt ägarens uppgift och verifierat via GitHub. Head 0480b7226610dd216eb0d9f764fa9f4d345b6aeb; faktisk CI-merge 54c0f74d78fbb0649ecc658fe1050c641d24d660, exakt föräldrar a7fa2aa2dd7f09702cea15b68ab4417359c43b2f och 0480b7226610dd216eb0d9f764fa9f4d345b6aeb. Head, CI-merge och mergad main 1715ba3a49c2fb5dda5a084123e8b98cf3a89949 har exakt samma tree 836740ca4a366855c9d69f1218e79ae0b5d5256c. Fem same-repository pull_request workflows attempt 1, samtliga steps success och fem exakta FULL_EVIDENCE_V1-markörer. Ingen rollback behövs. Main push-CI ännu inte samtliga färdiga vid verifiering; verifieringen avser de fem fulla PR-körningarna på identiskt träd.

| Workflow | Run | Job |
|---|---|---|
| LDView | [47990712530](https://github.com/erland/mcp-lego-renderer/actions/runs/47990712530) | 147222033646 |
| PDF | [47990712556](https://github.com/erland/mcp-lego-renderer/actions/runs/47990712556) | 147222033653 |
| Worker | [47990712628](https://github.com/erland/mcp-lego-renderer/actions/runs/47990712628) | 147222033973 |
| Service | [47990712618](https://github.com/erland/mcp-lego-renderer/actions/runs/47990712618) | 147222033444 |
| Release control | [47990712483](https://github.com/erland/mcp-lego-renderer/actions/runs/47990712483) | 147222033415 |

Faktiska jobbloggar granskade: service FULL/reuse=false, 67/67 tests, fem faktiska PostgreSQL-rollprofiler, verklig MCP SDK-transport, OAuth-bearer och HMAC-test PASS, separat verklig WebKit 1/1 PASS. HMAC-testet på detta träd inkluderar korrekt signerade gamla v1 model- och artifact-capabilities och avvisar dem, liksom tamper, fel origin/key och expiry. Worker FULL, historisk rendererjämförelse FULL/PASS (16 jobs, 4 negativa, 11 PNG, 15 PDF-sidraster, 2 CSV, 12 JSON, 12 manifests). Faktisk transfer 7/7 PASS inklusive versionsspecifik session-download, gamla route/kind avvisade, signed v2 owner/grant/hash/TTL/revocation, exakt PNG/PDF/CSV och byte-integritet. Dispatch/portal 2/2 PASS; testassertions på detta träd täcker två versioner med gemensamma filnamn och originalhash, separat job/artefakt-ID och korrekt versionNumber, modell/version/job-filter, cursor, foreign/conflicting filters, no-replay med idempotency key, borttagning av en version och bevarad annan version samt tombstone receipt. Verklig preflight och produktionsimage-builds/Compose PASS, inklusive legacy seed/restored/reset/after-reset/restored; endast disponibla fixtures. Strict source/notices PASS, NO_HIGH_CRITICAL_REPORTED för skannade images, release-control A22/B30/C22 och Compose-kontrakt PASS.

C1 och C2 COMPLETE, AC-013 teknisk CI PASS och relevanta tidigare regressionsgrindar PASS. Dokumentationsavslutning separat från redan mergad implementation, ingen kod- eller teständring. Intern portalbrygga och redundant versionnamn kvar enligt plan till D/E. Nästa CHANGE-001D är visuellt modellbibliotek; AC-014–015 och G:s sammanhängande acceptans återstår. F2/DEV-012 live och production_readiness fortsatt BLOCKED. Ingen mellanrelease, faktisk produktionsreset, deploy eller Modal-körning. Grön CI på avslutnings-PR före merge.
