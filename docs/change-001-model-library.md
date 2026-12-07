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
