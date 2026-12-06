# Funktionsspecifikation — målbild

## Syfte
Ta emot redan konstruerade LEGO-modeller (LDraw) och leverera korrekta renderade illustrationer samt bygganvisningar. Användbart oberoende av LEGO Modellbyggaren, som fortsätter äga konstruktion och byggsekvens.

## Aktörer
- MCP-klient/LEGO Modellbyggaren: överför modell, begär jobb, läser resultat.
- Användare: autentiserar sig, ansluter eget Modal-konto, hämtar privata artefakter.
- Operatör: driftsätter, övervakar, hanterar återställning.

## Krav
| ID | Prioritet | Krav |
|---|---|---|
| FR-001 | Must | Ta emot MPD/LDR som UTF-8-text eller native MCP-fil; liten Base64-fallback. |
| FR-002 | Must | Kontrollera format, referenser, cykler, resursgränser och saknade delar före körning; originalbytes bevaras med SHA-256. |
| FR-003 | Must | Rendera faktisk modellgeometri i PNG med isometrisk vy; ytterligare standardvyer vid behov. |
| FR-004 | Must | Tolka befintlig STEP/ROTSTEP och delmodeller; redovisa antal steg och stegvisa deltillskott. |
| FR-005 | Must | Generera PDF med omslag, byggsteg, delillustrationer per steg och komplett dellista från befintlig byggsekvens. |
| FR-006 | Must | Returnera verifierad liten PNG som MCP image-content, samt ägarskyddad nedladdningsväg för PNG/PDF/CSV/original. |
| FR-007 | Must | Autentisera via Google-baserat OAuth enligt verifierat referensmönster; intern utvecklingsauth får aldrig exponeras publikt. |
| FR-008 | Must | Använd personliga Modal-konton med kryptering och separat autentiserad inställningssida; inga nycklar i MCP. |
| FR-009 | Must | Köa uttryckligen beställda jobb, visa status, resultat och säkra fel; hämtning/validering startar inga renderingsjobb. |
| FR-010 | Must | Isolera användare, begränsa resursåtgång, hantera avbrott och undvik automatiska omkörningar med möjlig dubbeldebitering. |
| FR-011 | Must | Ge användaren möjlighet att ladda ned och radera privata modeller/resultat enligt dokumenterad retention. |
| FR-012 | Should | Rendera valt byggsteg, flera standardvyer, illustrerad dellista. |
| FR-013 | Could | Fotorealistisk Blender-rendering, interaktiv HTML, GLB. |
| FR-014 | Should | Responsiv privat webbportal med återgång till exakt begärd fil efter Google-inloggning. |
| FR-015 | Must | Återläsa ägarens verifierade originalmodell direkt som exakt UTF-8 via MCP upp till 64 KiB; större via privat nedladdning. |
| FR-016 | Must | På uttrycklig begäran utfärda en högst 10 minuter giltig signerad nedladdningslänk för en egen modell eller artefakt, utan separat browser-login; kontrollera fortsatt aktiv OAuth-grant och filintegritet vid hämtning. |

| FR-017 | Must | Säkerställ konfigurerad Modal-app (skapa vid behov) före ny uttryckligen godkänd jobbreservation och vid dispatch; separat read-only kontroll och explicit provisionering utan compute. Säker fasdiagnostik och oförändrat no-replay-skydd. |

## Regler
- Utan användbar STEP/ROTSTEP-sekvens (flera verkliga steg) kan modellen renderas, men ingen flerstegsinstruktion får presenteras som komplett. Returnera `BUILD_SEQUENCE_REQUIRED`. En uttryckligt avsedd enstegsmodell kan senare stödjas efter särskild produktregel.
- Delmodeller med egna steg byggs före användning; återanvändningar multipliceras korrekt i dellistan. Färgarv (16, och kantfärg 24 där relevant) samt rotationer måste hanteras korrekt. Testa mot oberoende förväntade resultat.
- Rendering bevisar inte mekanisk byggbarhet. Ingen automatisk omordning, kollisionsgaranti, delsubstitution eller modelländring.
- Saknad geometri eller ofullständig PDF är fel, inte lyckad leverans. Renderingsstatus och eventuell partiell artefakt skiljs tydligt åt.
- Endast kända officiella LDraw-delar och interna, säkra delmodellreferenser i MVP; inga externa filer, egna delar, texturer eller exekverbara kommandon från indata.
- PDF ska vara läsbar och återge de givna stegen. Vid otillräcklig byggsekvens eller otydlig placering rapporteras begränsning till Modellbyggaren.

## NFR
NFR-001: ägarisolering, minsta privilegium, HTTPS, hemligheter utanför kod och loggar.
NFR-002: versionslåsta verktyg/delbibliotek, hash och inställningar i manifest.
NFR-003: avgränsade jobb med CPU/minne/tidsbudget, inga nätverksanrop från renderingsprocessen.
NFR-004: verklig CI-rendering utan betald Modal, därefter separat godkänd liveacceptans.
NFR-005: portabel Python CLI för rendering; MCP är ett tunt protokollgränssnitt.
NFR-006: övervakning via jobb-ID, fas, varaktighet, sanitiserad felkod; inga URL:er med tokens eller råa indata i loggar.
NFR-007: initialt privat pilot, ingen permanent publik delning, inga generella 3D-arbetsytor. Explicit utfärdad kortlivad bearer-länk enligt FR-016 är enda avgränsade undantaget; behandla länken som en hemlighet.

FR-018 (Must): Överför exakt original och verifierade resultat via avgränsad binär transport i betrodd sandbox-helper; inga modellbytes i kommandoradsargument, loggar eller miljö. Kontrollera storlek och SHA-256 innan render respektive lagring; fel får inte ge omkörning eller publicering av delresultat.
