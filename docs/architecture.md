# Målarkitektur

## Översikt
```mermaid
flowchart TD
 B[LEGO Modellbyggaren eller annan klient] -->|MPD/LDR + jobbval| A[MCP / Fastify TypeScript]
 U[Privat webbsida] --> A
 A --> D[(Extern PostgreSQL)]
 A --> V[(Privat artefaktvolym)]
 D --> W[Node dispatcher]
 W --> C[TypeScript Modal controller]
 C --> S[Isolerad Linux Sandbox]
 S --> R[Python rendering CLI]
 R --> L[LDView + officiellt LDraw]
 R --> P[ReportLab PDF layout]
 C --> W
 W --> V
 A -->|PNG image-content + privata länkar| B
```
Google OIDC är upstream; den separata MCP-tjänstens OAuth-server utfärdar egna resursbundna JWT. Coolify terminerar TLS. Ingen delning av signeringsnyckel, DB, owner-ID-namespace eller volym med Blender Workspace.

## Komponenter
- `renderer/`: Python CLI/bibliotek för strikt MPD-preflight, referensanalys, renderingsadapter, byggstegsmanifest, PDF-adapter och artefaktvalidering. Testbar lokalt utan MCP.
- `service/`: Node 22 + TypeScript/Fastify, MCP SDK, Zod, PostgreSQL, JOSE enligt referens. Auth, privat inställningssida, modellinmatning, jobb- och artefakt-API.
- `service/src/jobs/controller.ts`: fast TypeScript-controller via låst Modal JS SDK; isolerad sandbox, överför filer, kör enbart betrodd Python CLI, hämtar och kontrollerar resultat, avslutar sandbox även vid fel (ADR-007).
- `service/src/jobs/dispatcher.ts` och `dispatch-main.ts`: privat dispatcher i separat process/image. DB-claim atomär; ägarens Modal-token laddas endast från claimad rad.
- `deploy/`: Coolify compose med migrate-gate, API, worker, privat delad volym och extern PostgreSQL.
- `tests/`: fixtures, parser/integritet, real Linux-rendering/PDF, MCP HTTP, auth, isolation, Docker, deployment. Inga verkliga hemligheter.

## Data och livscykel
En modelluppladdning är immutable; inget projektrevisionssystem i MVP. Modeller, jobb, artefakter, konton och OAuth-grants har ägarreferens. Jobb knyts till modellhash, options, engine/library-version. Artefaktmanifest innehåller fil-ID, media type, storlek, SHA-256 och proveniens. Separat staging och atomisk publicering, DB-avstämning vid avbrott. Radering får inte konkurrera med aktivt jobb. Definiera TTL och kvoter innan pilot.

Jobbstatus: queued → running → completed/failed/cancelled/needs_recovery. Cancellation är begärd tills sandbox avslut bekräftats; osäker exekvering sätts needs_recovery, aldrig automatisk replay. Faser och heartbeats exponeras utan hemligheter. Idempotensnyckel per ägare för queue-anrop.

## Tillitsgränser
- Ingen fri Python, shell, filväg, URL till externa delar eller rendererflagga från klienten.
- Native MCP-URL betraktas som obetrodd: HTTPS, begränsade redirects, DNS/IP-pinning eller nätverksegress-kontroll, total timeout, strömmande storleksgräns. Testa IPv4/IPv6 och omdirigeringar. Inga signed URLs i loggar.
- MPD-parser tillåter begränsad standarddialekt; normaliserad säker arbetskopia skrivs separat. Blockera traversering, absoluta sökvägar, filnamnskollisioner, inbäddade okända meta-kommandon med sidoeffekter, rekursion och expansion bombs. Inga godtyckliga externreferenser. Renderer arbetar utan nät och hemligheter.
- Alla DB-frågor och nedladdningar ägarfiltreras; verifiera bytes/hash/type/dimensioner före leverans. PDF valideras för sidantal, förväntade bilder och frånvaro av oväntade aktiva element.
- Modal image pinnas med digest; officiellt delbibliotek med release och SHA-256, attribution och licensvillkor.
- CPU först; GPU och Blender först efter separat beslut.

## Alternativ och beslut
ADR-001: MPD som stabilt gränssnitt, inte gemensam intern JSON.
ADR-002: LDView för all geometri. LPub3D:s headless-PoC misslyckades i två versioner och båda renderarlägena; aktivera den planerade reservlösningen: egen enkel PDF-layout med ReportLab, LDView-bilder och verifierat stegmanifest. Utvärderas i DEV-002; ingen egen 3D-renderare.
ADR-003: återanvänd selektivt TypeScript-plattformsmönster från Blender Workspace; bygg inte ett generiskt workspace.
ADR-004: Coolify kontrollplan och owner-billed Modal som planerad produktionsväg; lokala Docker/CLI-tester först.
ADR-005: separat privat datalagring och separat OAuth-resurs; ingen delning av credentials.
ADR-006: deterministisk MCP utan LLM. Modellbyggaren äger konstruktionsändringar och eventuell AI-baserad visuell QA.

ADR-007 (DEV-009): Använd befintlig versionslåst Modal JS SDK 0.11.2 i TypeScript-kontrollplanet istället för en separat Python SDK. SDK:n stöder sandbox blockNetwork, resursgränser, filsystem och exec. Minskar credentialöverföring mellan processer och dependency-yta; renderingsmotorn och dess fasta CLI förblir Python. Ingen ändring av tillitsgräns. Lokalt fake-SDK/real Docker och TypeScript-build är verifieringsgrind; Modal liveacceptans kvarstår. Ett jobb ger initialt en vy enligt befintligt filnamnskontrakt; flervy kräver separata explicita jobb eller senare kontraktsutökning.

Besluten beskriver målbild och stegvis implementation; se respektive verifieringsdokument för faktisk status.
