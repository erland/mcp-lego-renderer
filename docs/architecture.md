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


ADR-008 (DEV-012A-SIMPLIFY-DB): en till tre valfria PostgreSQL-inloggningar för tre verkliga körprocesser. DATABASE_URL obligatorisk; MIGRATION_DATABASE_URL och DISPATCH_DATABASE_URL valfria. API har en pool för metadata, OAuth och Modal, dispatcher en för kö/artefakter och nödvändiga Modal-läsningar. Migrationen verifierar roller genom faktisk inloggning och binder GRANT/TO med citerade identifierare samt beständig rollbindning; inga automatiskt skapade logins eller lösenord. Två/tre distinkta logins behåller respektive gräns när migration inte delas; dispatcher utan ägarroll har ingen OAuth-schemaåtkomst och kan inte ändra Modal-konton när den är separat från API. Alla owner-context-frågor behåller forced RLS och explicita owner-predikat; global dispatch-policy är begränsad till frånvaro av owner-context. Delade logins förenar befogenheter och reducerar skydd mot komprometterad DB-credential; en tabellägare kan avaktivera RLS. Detta accepteras bara som förenklad egen pilot, inte som likvärdig härdning. Ändrad rollidentitet efter första migration kräver offline-ACL/ägarskapsmigrering; automatisk nyinstallation och versionsuppgradering gäller oförändrad profil. Gamla migrationsfiler ändras inte; tidigare obunden femrolls-DB blockeras explicit. Befintliga femrollstester bevaras som regression, nya tester kör riktiga en-, två- och trelogin-profiler med godtyckliga rollnamn. Beslut ersätter tidigare krav på fem produktionslogins.

Tillägg till ADR-008: samma anslutningsresolver används för split-variabler och URL-läge. Split-credentials kodas internt en gång och aldrig genom skalinterpolation; lösenord anges bokstavligt i Coolify. Compose fördelar endast effektiva runtime/dispatcher-credentials till respektive process, migrate validerar hela konfigurationen. Icke-tomma värden i båda lägen blockeras, liksom annan login utan eget lösenord. Ingen ändring av befintlig rollbindning, SQL-migrationer eller RLS.

ADR-009 (DEV-012B-REPAIR): Ägaren har godkänt publika GHCR-images som målbild, fortsatt privat drift med oförändrad OAuth/allowlist/isolering. Tre images publiceras från exakt tag, ingen latest eller överskrivning. Säkerhetsskanning och source-before-image-grind; motsvarande källarkiv/notices kopplas till exakt revision och image-ID och verifieras som publicerade release-assets före push. GHCR-digest och manifestets config-ID verifieras efter push. Synlighetsbyte är ett separat engångsbeslut av ägaren efter release; ej automatiskt. Egen kodlicens avvaktar. Compose från main är ett stabilt kompatibelt kontrakt, auto-deploy av, LEGO_VERSION styr API/migrate/dispatcher. Aktiverad admission/dispatch hämtar release-manifest.json en gång och validerar version, inbyggd buildrevision och registry-referenser, sedan oförändrad digest- och provenance-bunden jobbkörning. Vid avstängd rendering krävs inte nät för metadata. Manuella digest-overrides för CI/recovery kvar. Normal tagg skyddas av no-overwrite i workflow, inte av en global GHCR-immutabilitetsgaranti.

ADR-010 (DEV-012B-STORAGE-SIMPLIFY-01): för privat pilot ersätt manuellt hårt begränsad bind mount med Compose-provisionerad egen named volume (Blender Workspace-mönster, ingen delning). Ägarisolering, immutable SHA-256-filer, 384 MiB/ägare, UID 10001/mode 0700, RLS och migration kvar. Global 2 GiB logisk filbudget inklusive orphans/staging och fysisk ledig-diskreserv 256 MiB plus inodekontroll; gemensamt PostgreSQL advisory xact-lock efter owner-lock för writes/GC, inga nya SQL-migrationer eller grants. Fysisk hostdiskisolering kräver separat kvoterad underliggande lagring; applikationskontroller är inte fysisk kvot. Offline verifierad migrering från tidigare bind (DB-referenser, hash, UID/mode, idempotent no-overwrite, källa read-only); ny image-version krävs, tidigare Compose och data bevaras för kontrollerad rollback. Liveacceptans kvarstår.


ADR-011 (DEV-012B-OAUTH-ORIGIN-01): behåll OAUTH_ALLOWED_REDIRECT_URIS och dess befintliga exakta regler; stöd dessutom kanoniska HTTPS-origin utan avslutande slash. Inspirerat av Blender Workspace, service/src/auth/google-server.ts vid 35266454940841395a0ae8400d278b3bc666fb83, utan kodöverföring. Inga wildcard/subdomän-/prefixmatchningar; säkra fullständiga kanoniska redirect-URI:er krävs vid DCR och alla policykontroller. DCR sparar exakta URI:er; authorize och token kontrollerar klientens exakta URI, SQL-kodutbyte behåller client/URI/PKCE/resource-bindning. Consent behåller aktuell policykontroll. Google upstream-callback, host/origin-CSRF, rate limits, email-allowlist och policyepoch bibehålls. En bredare origin-regel innebär förtroende för dess samtliga godtagbara callback-sökvägar, inklusive risk för öppna redirects; exakt regel är striktare. Ingen DB-migration. Byte mellan exakt URI och origin ändrar policyhash och återkallar gamla grants/sessioner/flows; oförändrad normaliserad lista bevarar dem. Ingen skarp release eller liveauth i detta steg.

ADR-012 (DEV-012B-MODAL-REPAIR-01): live Safari-observation visar Origin: null vid form-POST från no-referrer-dokument, vilket exakt origin-kontroll avvisar. Gemensam HTML-generator sätter strict-origin endast för dokument med formulär; övriga svar behåller no-referrer. Origin med scheme/host/port men aldrig path/query får skickas i Referer från formulärsidan, även vid OAuth callback med query. Behåll exakt Host och Origin, avvisa null/saknad origin på muterande browserformulär, session/CSRF, CSP, PKCE och policyepoch. Ingen ändring av Modal SDK, timeout, child-process-isolering eller produktionsberoenden. Diagnostik använder endast fasta route labels, metod, status, duration, fasta fel-/händelsekoder; inte rå URL, query, headers, body, identitet, credentials eller SDK-feltext. Separat WebKit-testverktyg i CI (utanför produktionslock/image); riktiga formulär över loopback HTTPS med engångscertifikat, PostgreSQL, fiktiva credentials och mockad OIDC/Modal. Live Safari och faktisk Modal verifieras separat efter ägarens release/deploy.

ADR-013 (DEV-012B-WEB-UI-01): håll server-renderad HTML utan ramverk, JS eller externa resurser. Gemensam CSS med exakt SHA-256 CSP-hash; no unsafe-inline, bibehållen strict-origin endast för formulärdokument och no-referrer i övrigt. Browsernavigation (Accept text/html) till privat download utan session omdirigeras till befintlig settings/login med strikt lokal /download/{model|artifact}/UUID. Mål lagras i befintlig engångsflow JSONB, återvalideras efter Google-callback och kan inte bli extern redirect eller OAuth-consent. En resume=1-markör (inte autentisering) stoppar automatisk loop om sessionen saknas efter callback; visa råd om extern browser. Icke-browser utan session får fortfarande 401, fel ägare/okänd resurs 404, integritet verifieras som tidigare. Oförändrade Secure/HttpOnly/SameSite, policyepoch, RLS, Host/Origin/CSRF, PKCE. Read-only lego_get_model_source återanvänder verifierad owner-fil, max 64 KiB före läsning och efter, exakt UTF-8 roundtrip med SHA-256; större filer via privat download, aldrig truncering eller godtycklig filväg. PDF transport: behåll verifierad privat länk, protokollmässigt möjligt med embedded binary resource men ChatGPT-filpresentation inte verifierad; ingen base64-PDF i modellkontext eller ny publik token. Se docs/dev-012b-live-verification.md och docs/pdf-transfer-evaluation.md.

ADR-014 (DEV-012B-DOWNLOAD-01): ägaren godkände att införa kortlivad bearer-capability för explicit begärd fil, inspirerat av Agent Workspace src/artifact/artifact-download.ts och docs/artifact-handoff.md vid c973c46c9bea62fdb953233b8c8230d789d352fc; Blender Workspace DEV-052/057 vid 35266454940841395a0ae8400d278b3bc666fb83 som jämförelse. Egen implementation; inga kopierade hemligheter, användardata eller extern kod. Utökar ADR-013, inte ersätter privat cookie-baserad portal. En explicit MCP-tool med aktiv lego:read OAuth-grant utfärdar signerad URL för ägarens befintliga model/artifact-ID och SHA-256. Max 600 s. HMAC-SHA256 med timing-safe jämförelse och separat 32-byte HKDF-nyckel från befintlig Ed25519 DER, salt canonical origin, info lego-renderer/private-download/hmac/v1; rotation av OAuth signing key invaliderar länkar, ingen ny env. Payload är signerad, inte krypterad; endast opaka ID, scope, hash och expiry, inga credentials utöver själva capabilityn. Aktiv grant (owner/client/scope/resource och policyepoch) kontrolleras även vid varje ny fetch. Raderad, korrupt, återkallad, utgången eller manipulerad länk ger 404; resursgräns 429. Återläsning sker via befintlig RLS/owner storage, verifierar bytes och exakt hash, fast filnamn, attachment. Länken kan användas flera gånger under giltighetstiden, även av någon annan som får den; detta är en explicit begränsning, inte permanent publik delning. Återkallelse påverkar nya anrop, inte redan överförda bytes. Ingen per-länk DB-tabell, ingen Modal. Fast /download/signed?token=...; no-store, no-referrer, nosniff, noindex; app loggar endast route template. TLS-proxy/CDN/APM får inte registrera query eller full URL för denna endpoint; måste verifieras före liveacceptans. Inga signerade länkar i vanlig metadata/listning, ingen automatisk utdelning. Ingen direkt PDF-binary-transport till modellkontext.
