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

CI utan live credentials måste köra verklig lokal Linux rendering. Auth/Modal simulering rapporteras som test, inte live. DEV-012 är obligatorisk live-gate för produktionsrelease; utgifter kräver separat uttryckligt godkännande.

Privat pilot v0.1.0: DEV-012A kräver verifierad privat releasegrind med mockad registry och HTTP-feltest, oförändrade säkerhetsgrindar. DEV-012B kräver faktisk ägarbekräftad privat GHCR-ACL, separat releasegodkännande, autentiserad pull och anonym nekad åtkomst, endast eget Google-konto, inga Modal-jobb. Fullständig extern distribution är separat scope och inte godkänd. DEV-012C verifierar även villkor och mekanism för privat Modal-import före kostnad.

DEV-012A-SIMPLIFY-DB: verklig PostgreSQL 16-test för alla fem partitioner av tre logiska loginroller, godtyckliga identifierare, initial migration/prefix-uppgradering med bevarad data och historik, produktions-CLI med oförändrade roller, default-URL, superuser/olika DB/ändrad rollbindning nekas, owner-scope och dispatch-claim/cancel, separerad roll får inte ändra RLS eller role_binding, separat dispatcher får inte läsa OAuth eller uppdatera Modal. Faktisk Compose med tre logins samt en login (endast DATABASE_URL), API-start och omstart, restore-regression, inga kostnader eller externa tjänster. Ägarprofilens begränsning är dokumenterad; ingen automatisk ombindning av befintlig DB.

DEV-012A-SIMPLIFY-DB konfigurationstillägg: samma fem verkliga PostgreSQL-profiler med split-läge och URL-läge, distinct testlösenord med URI-reserverade tecken, procentsekvenser, dollartecken, citat, backslash, Unicode och blanksteg; produktions-CLI uppgraderar med split, återstartar med URL utan ombindning. Negativa konfigurationstester (blandade lägen, saknade värden, port/host/sslmode och separat login utan lösenord). Faktisk Compose med tre URL-logins, tre split-logins och en split-login med bokstavligt dollar-/URI-lösenord, verifierad credentialfördelning utan utskrift och nekad blandad konfiguration före API-start. Inga nya produktionsbehörigheter, inga riktiga lösenord i CI.
