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
