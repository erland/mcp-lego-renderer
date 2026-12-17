# MCP LEGO Renderer

> **Aktuell utvecklingsinriktning (CHANGE-001G, tekniskt verifierad):** versionshantering, manuell retention inom kvoter och MCP v2 är implementerade och tekniskt verifierade. MCP använder logisk `modelId`, exakt `versionId` för generering och originalhämtning samt versionsbundna jobb och artefakter. Se [MCP-kontrakt v2](docs/interface-contract.md), [förändringsplanen](docs/change-001-model-library.md) och `.system-builder/work-status.yaml`. Modellcentrerad portal med kort/lista, sökning och separat Jobs är implementerad och tekniskt verifierad i D. Versionsväljare, versionshantering, senaste filer per typ och jobbgrupperad historik är implementerade och tekniskt verifierade i E. Privat sessionsbaserad PNG/PDF-förhandsvisning, begränsade escaped CSV/JSON/MPD-vyer, versionsbundna modellbilder och logisk/fysisk lagringsöversikt är implementerade och tekniskt verifierade i F. Samlad teknisk acceptans är verifierad i G (PR #50); den aktuella [F2-planen](docs/imp-001f-live-plan.md) beskriver kontrollerad v1→v2-cutover, migration 009 och separat resetbeslut. Historiska v1-verktyg och 30/90-dagars retention gäller inte v2. Äldre utvecklingshistorik nedan är historisk referens. F2/DEV-012 liveacceptans återupptas efter grön merge av G och separat ägarbeslut; ingen mellanrelease eller produktionsgodkännande.

CREATE. Fristående tjänst för deterministisk rendering av LDraw MPD/LDR och PDF-bygganvisningar. DEV-001 har verifierat verklig Linux-rendering med LDView 4.7. DEV-002 har verifierat faktisk PDF-bygganvisning med LDView och ReportLab. DEV-003 har verifierat den gemensamma renderingskärnan med 25 kärntester, verklig PNG/PDF-regression och visuell acceptans av båda testmodellerna på Linux. DEV-004 produktions-CLI och worker-image är verifierade på Linux med faktiska PNG/PDF/CSV, artefaktmanifest, resurskvoter och cold/warm CI-cache. DEV-005 har verifierat MCP-grund och privat metadata med verklig PostgreSQL/HTTP MCP, ägarisolering och incheckat npm-beroendelås. DEV-006 har verifierat Google OIDC med simulerad upstream, separat OAuth-server, resursbundna JWT, refresh-rotation och privata inställningar i verklig PostgreSQL/HTTP CI med incheckat npm-lås. Liveacceptans och produktionshärdning återstår. DEV-007 har verifierat tre inmatningstransporter, SSRF/TLS-policy, privat immutable storage och byte-exakt leverans av faktiska worker-artefakter via PostgreSQL/OAuth/MCP/HTTP. Live native host/egress och storage-livscykel återstår. DEV-008 har verifierat personliga Modal-konton, owner-bound AES-256-GCM, separat RLS-roll, privat settings/CSRF och MCP-status med verklig PostgreSQL/HTTP och simulerad provider. Faktisk Modal-liveacceptans återstår. DEV-009 har verifierat dispatcher, ägarbunden Modal-controller, fast CLI och säker resultatpublicering med verklig PostgreSQL, simulerad SDK och två faktiska offline Docker-renderingar. Live Modal återstår.

## Starta nästa utvecklingssteg
Utgå från aktuell GitHub-branch/PR och `.system-builder/work-status.yaml`. DEV-012A-SIMPLIFY-DB och DEV-012A är COMPLETE: separata DB_HOST/DB_NAME/DB_USER/DB_PASSWORD med valfria roll-overrides, alternativt DATABASE_URL och valfria URL-overrides. Alla fyra workflows PASS, 43/43 servicetester, faktisk Compose och säkerhetsskanning verifierade. DEV-012B-REPAIR verifierar förenklat releaseflöde; därefter **DEV-012B** (publika versionsmärkta images efter tekniska releasekontroller och manuell licensuppfyllelse, egen privat Coolify-installation; ingen Modal ännu) enligt `docs/development-plan.md`. Bifoga den ursprungliga `blender-workspace-main.zip` när källåteranvändning behövs. Sätt inte steg till COMPLETE utan verifiering.

## Dokument
- [Funktionsspecifikation](docs/functional-specification.md)
- [Arkitektur](docs/architecture.md)
- [Källanalys och återanvändning](docs/source-reuse.md)
- [Gränssnitt](docs/interface-contract.md)
- [Risker och genomförbarhet](docs/risk-feasibility.md)
- [Utvecklingsplan](docs/development-plan.md)
- [Acceptans](docs/acceptance.md)
- [Driftsättningsprofil](docs/deployment.md)

GitHub-repo: `erland/mcp-lego-renderer`.

[DEV-001 verifiering](docs/dev-001-verification.md) · [Lokal PoC](poc/README.md)

[DEV-002 verifiering](docs/dev-002-verification.md) · [PDF PoC](pdf-poc/README.md)

[DEV-003 verifiering](docs/dev-003-verification.md) · [Renderer core](renderer/README.md)

[DEV-004 verifiering](docs/dev-004-verification.md) · [Worker CLI](worker/README.md)

[DEV-005 verifiering](docs/dev-005-verification.md) · [Service](service/README.md)

[DEV-006 verifiering](docs/dev-006-verification.md)

[DEV-007 verifiering](docs/dev-007-verification.md)

[DEV-008 verifiering](docs/dev-008-verification.md)

[DEV-009 verifiering](docs/dev-009-verification.md)

DEV-010 har verifierat privat portal, explicita MCP-jobbeställningar, kvoter och retention med verklig PostgreSQL/HTTP MCP och två faktiska offline Docker-renderingar. Se [DEV-010 verifiering](docs/dev-010-verification.md). Inget live Modal-jobb startat.

DEV-011 har verifierat tre verkliga produktionsimages, lokal Compose/migrationsgrind, backup/restore, recovery och retention. Releaseflödet är testat utan skarp GHCR-publicering. Se [DEV-011 verifiering](docs/dev-011-verification.md) och [driftsättning](docs/deployment.md). Ingen skarp release/deploy eller debiterbar körning.

[Installationsguide för Coolify](docs/installation.md) · [Konfiguration](docs/configuration.md) · [Drift och underhåll](docs/operations.md) · [Releaseberedskap](docs/dev-012a-verification.md)

REPAIR-02: Fastify 5.12.8 och Ubuntu-baserad dispatcher. Verkliga image scans och npm audit utan HIGH/CRITICAL; samtliga fyra workflows PASS. Se [verifieringsresultat](docs/dev-012a-verification.md). Aktuell målbild är publika GHCR-images med [releaseguide](docs/private-pilot-release.md), fortsatt ägarbegränsad privat tjänstepilot. Egen kodlicens avvaktar. Coolify hämtar compose.yaml från main, LEGO_VERSION styr val av release. Historiskt tillämpades automatiserade käll- och säkerhetsgrindar före image-push; dessa har ersatts av IMP-003. Inga nya tredjepartskällarkiv skapas. Tidigare källreferenser och notices publicerades med varje release. Se [releaser och källmaterial](https://github.com/erland/mcp-lego-renderer/releases). Synlighet ändras av ägaren först efter komplett release.

**CHANGE-001H (tekniskt verifierad i PR #51):** enklare opt-in v1→v2-cutover med LEGO_ALLOW_LEGACY_RESET=1 i migrate, endast före 009 på exakt legacy-prefix och med runtime avstängd, verifierad backup/provider-cleanup. Se [installation](docs/installation.md). Ingen automatisk rensning som standard eller av v2-data.

Aktuell prioritering: IMP-003E tekniskt klart; [CHANGE-002](docs/change-002-instruction-quality.md) förbättrar bygginstruktionerna. REV2 tekniskt och visuellt verifierad: en modellbild per stegsida i originalfärger, magenta kantmarkering för nya delar där synlig, annars normal bild med förklaring. Delikoner, originalmodell, steg och BOM oförändrade. [REV3](docs/change-002b-rev3-regression.md) och B COMPLETE: exakt borg-100, 50 A4-sidor, 47 byggsteg, 42/42 partiella steg med kantmarkering; visuell review godkänd med dokumenterad siktbegränsning. Ägarbeslut: [CHANGE-002B-CLEANUP](docs/change-002b-cleanup.md) före C/D; avveckla tillfälliga visuella experiment men behåll faktisk offline-regression. CLEANUP COMPLETE i CI 48401685908: production-artefakt −76,4%, observerat produktionsverifieringssteg −14,3%, samtliga kvarvarande PDF-sidor och PNG-resultat oförändrade. C nästa efter merge av PR #55 och gröna senaste checks. Ingen release, deploy eller Modal; separata livegrindar kvar.

**Aktuell bygg- och releaseprocess (IMP-003E):** [CI](.github/workflows/ci.yml) bygger och testar produktion en gång, [Release](.github/workflows/release-images.yml) bygger färskt, testar och publicerar samma images, [Security](.github/workflows/weekly-security.yml) skannar endast publicerade images veckovis eller manuellt. Ingen historisk storlekskontroll, egen CI-reuse eller automatiserad käll-/licens-/sårbarhetsgrind för release. Se [aktuellt beslut](docs/imp-003-build-simplification.md). Tidigare arbetssteg och rapporter i README är historiska.

CHANGE-002C COMPLETE: [gruppering av identiska delmodellinstruktioner](docs/change-002c-grouping.md) verifierad i CI 48405172765 och faktisk PDF-granskning; borg 50→34 sidor. D nästa efter merge av PR #56 och gröna senaste checks. Original, fysisk BOM och expanderade events kvar. Ingen release, deploy eller Modal.

CHANGE-002D COMPLETE: [kompakt A4-layout](docs/change-002d-compact-layout.md) verifierad i CI 48452941258 och faktisk PDF-granskning; två enkla steg per sida när säkert, tydligare byggantal, tvåkolumns fysisk dellista. Borg 34→24 sidor (50→24 totalt), alla 184 bildplaceringar pixelidentiska i ordning och fysiska kvantiteter bevarade. E nästa efter merge av PR #57 och gröna senaste checks. Ingen release, deploy eller Modal.

CHANGE-002D2 REV2 COMPLETE: [svensk bygginstruktion och förenklade delrutor](docs/change-002d2-swedish-instructions.md), verifierad i CI 48463126280 och faktisk PDF-granskning. Fet kvantitet, delnummer och engelskt färgnamn, inga redundanta stegetiketter, innehållsanpassade ramar. Samma sidplan, 184 pixel-/positionsidentiska bildplaceringar och fysisk BOM. E nästa efter merge av PR #58 och gröna senaste checks. Ingen release, deploy eller Modal.

CHANGE-002D3 REV2 COMPLETE: [löpande stegnumrering och borttagna rutintexter](docs/change-002d3-global-step-numbering.md), verifierad i CI 48482139732 och faktisk PDF-jämförelse. Exakt 67 rutintexter borttagna; båda fallback-varningar testade, övrig text, 184 bildplaceringar, 67 ramar, marginaler, sidplan och fysisk BOM oförändrade. E nästa efter merge av PR #59 och gröna senaste checks. Ingen release, deploy eller Modal.

CHANGE-002E COMPLETE: [integrerad offlineacceptans](docs/change-002e-offline-acceptance.md), CI 48490509187 och faktisk PDF-granskning. 8 PDF:er/76 sidor, 60 distinkta sidor visuellt granskade, alla 60 tidigare sidor pixelidentiska med main. Ny nästlad fixture och kontrollerad fallback PASS; A 14→9 sidor, borg 50→24 sidor. Samtliga CHANGE-002-steg offline COMPLETE; inga runtime-ändringar i E. Merga PR #60 efter gröna senaste checks; separat ägarbeslut om release/live. Ingen release, deploy eller Modal.

CHANGE-003 COMPLETE: [små delmodeller direkt på monteringssidan](docs/change-003-subassembly-callouts.md), CI 48541290742 och faktisk PDF-granskning. Basic 5→4, nested 16→14, ny trestegsfixture 6→4 sidor, oförändrat renderingsarbete. 9 PDF:er/75 sidor verifierade; originalbilder, byggordning, fysisk BOM och fallback-varningar bevarade. Konservativa callout-regler och kvarstående begränsningar dokumenterade. Merga PR #61 efter gröna checks; separat ägarbeslut om release/live. Ingen release, deploy eller Modal.

CHANGE-004 REV3 COMPLETE: [synlighetsbaserad kamera och hjulmarkering](docs/change-004-wheel-presentation.md). 16 snedvyer (±30°/±65°), explicit ROTSTEP bevarad, komplett hjul räknas som en del, inga extra renderingsanrop. Full CI 48722323380 PASS och faktisk visuell granskning av 16 PDF:er/99 sidor. Merga PR #62 efter gröna checks; release/live kräver separat ägarbeslut.

**CHANGE-005 (under verifiering):** rendering och bygginstruktioner utan separat kostnadsbekräftelse, fortsatt personligt Modal-konto och kvoter. Visuell MCP-granskning via `lego_get_render_image({jobId})` efter completed, alternativt befintligt artifactId. Välj högst 1024 × 1024 för inline-bild. [Kontrakt och ändring](docs/change-005-render-mcp.md).
