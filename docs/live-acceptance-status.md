# Liveacceptans – avstämning 2026-12-06

Teknisk CI och liveacceptans är separata. PR #16–20 är mergade och samtliga fem PR-flöden har PASS för respektive head; senaste main 52f800cb13643772492f31e49e542f29b2dfb607 har också fem PASS (se work-status.yaml för run-ID:n). REPAIR-03/04 är historiska försök, inte bevis för att dåvarande transport fungerade live. REPAIR-06 löste den verifierade ENTRYPOINT-konflikten. REPAIR-07 är verifierad i CI men ny liveversion/återhämtning är inte bekräftad.

| Kontroll | Faktisk evidens | Status |
|---|---|---|
| Privat MCP, OAuth, personlig Modal | Ägarens tidigare anslutning och faktiska autentiserade verktygsanrop | Delvis live PASS; negativa cross-owner, refresh/revocation och proxyloggar kvar |
| Modelluppladdning | Integrationstest-01, 137 byte, två delar/två steg, SHA-256 c13f6c0aaff4b887cba3c2e7561166a9f2e828a38261005ea21d5f4cf07d7995 | Textuppladdning PASS; native och base64 live kvar |
| PNG | Jobb a1391d17-065e-40d6-83cb-392006b7feff, completed, 512x512 iso, 72.103 s; artifact model.png, 36366 byte, SHA-256 11c0ec07aecf23b9cf093e42475976b533636d93936ab86f3ac7e53e08d9f843; MCP image-content hämtad i tidigare test | PASS för detta lilla fall |
| AT-01 PDF/BOM/PNG/JSON | Jobb ff0f025b-0197-441c-8296-6d4bd6182a36, queued, starttid null, inga artefakter vid senaste faktiska MCP-kontroll | BLOCKED live; återstart av befintlig dispatcher på samma release när DB är frisk, följ samma jobb |
| AT-02 valt byggsteg | Inte kört live | Pending |
| AT-03/04 större faktisk MPD och PDF | Inte kört live | Pending |
| AT-05 privat hämtning/integritet | Metadata och PNG hämtade; faktisk PDF, CSV/JSON-innehåll, signed links/utgång/återkallelse, proxyloggkontroll kvar | Partial |
| AT-06/07/08 no-replay, cancel, delete, kvot, cleanup, kostnad | Real PostgreSQL/offline regression PASS; operatörens livekontroll kvar | Pending |
| AC-009 driftsättning/backup/restore/rollback | CI Compose PASS; faktisk Coolify-operatörskontroll, DB-recovery i driftsatt REPAIR-07, backup/restore och rollback kvar | Pending |

Ingen ny release eller driftsättning har initierats av IMP-001A; ingen kostnadsgodkänd compute har startats. Den ursprungliga orsaken till PostgreSQL:s 57P01-frånkoppling är fortfarande okänd. Starta inte om ett redan claimat jobb; bevara release- och claimfencing. Köade jobb är releasebundna: dränera eller cancel före versionsbyte. DEV-012B, DEV-012C och DEV-012 förblir ofullständiga. DEV-013 är fortsatt reserverad för Modellbyggaren.


## Avstämning 2026-12-07 och ägarbeslut
Tidigare köat AT-01 ff0f025b-0197-441c-8296-6d4bd6182a36 avbröts (cancelled före start) vid versionsbyte. Nytt AT-01 8283944c-7ebf-46a5-8048-1afa080f69a8 completed, fyra artefakter inklusive verifierad fyrsidig A4-PDF och CSV/JSON-innehåll, SHA-256. AT-02 863475a8-c45f-4b4e-9e75-b02c053bbf97 completed, en röd bit i 512x512 steg 1. AT-03 modell 4407e5b0-8f15-4e5c-9b58-718319bd4b48, 1530 byte, 100 delar/15 steg, exakt återläst original och kvot. AT-04 8a2c6b92-b148-48fd-9edc-2ddf65cb362c completed, fyra artefakter, 17-sidig PDF, 100 delar/15 steg, fyra delmodellinstanser och fem färger verifierade mot original, CSV/JSON/PDF och nedladdade SHA-256. Dessa resultat från tidigare faktiska MCP-anrop och uppladdade artefakter är PASS inom respektive scope; den äldre tabellen ovan är historisk. AT-05–08 och övriga negativa auth/native/base64/backup/restore/rollback/DB recovery/kostnadskontroller kvar helt eller delvis. Kvotändringens liveverifiering kvar. Ägaren har uttryckligen skjutit upp återstående liveacceptans till IMP-001F. Detta är inte PASS för DEV-012B/C och inte godkännande av release/deploy. Inga nya jobb i IMP-001B.
