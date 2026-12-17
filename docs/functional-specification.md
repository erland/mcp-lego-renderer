# Funktionsspecifikation — målbild

## Syfte
Ta emot redan konstruerade LEGO-modeller (LDraw), förvalta ett privat versionshanterat modellbibliotek och leverera korrekta renderade illustrationer samt bygganvisningar för exakt vald modellversion. Användbart oberoende av LEGO Modellbyggaren, som fortsätter äga konstruktion och byggsekvens.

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
| FR-005 | Must | Generera PDF med omslag, byggsteg, delillustrationer per steg och komplett dellista från befintlig byggsekvens. En modellbild per byggstegspanel (två enkla paneler får dela A4-sida) med bevarade originalfärger och avvikande synliga kantlinjer på nytillkomna fysiska delar när möjligt; normal originalbild med tydlig förklaring om markering inte kan användas eller synas. Ingen rutintext när alla delar är nya eller kantmarkeringen fungerar. För den verifierade hjulgenvägen 4624c01 markeras både fälg och däck, med originalfärger bevarade; hjulgenvägen räknas fortsatt som en del. PDF:n väljer en av ett begränsat antal kameravinklar runt modellen, ovan- och underifrån, via uppskattad synlighet av samtliga nytillkomna delar utifrån den officiella delkatalogens geometriska utbredning. Prioritera den minst synliga nya delen och därefter genomsnittlig synlighet; använd endast sneda automatiska vyer (16 kandidater, lutning ±30° och ±65°, fyra azimuter per lutning) och behåll föregående vy inom samma delmodell när den är nästan likvärdig med bästa vy. Vid okänd geometri eller överskriden arbetsbudget används ordinarie vy. Inga provrenderingar. Alla uttryckliga ROTSTEP-vyer, inklusive default-identiska och END, respekteras. Exakt likvärdiga delmodellsekvenser får visas gemensamt med totalt byggantal, instruktioner per exemplar och entydiga monteringsreferenser; samtliga ursprungliga instanser och fysiska kvantiteter bevaras. Svensk PDF som standard, inramad delruta, tydlig löpande PDF-stegnumrering, kompakta etiketter med antal, LDraw-delidentifierare utan .dat med variantsuffix bevarade och officiella engelska färgnamn från betrodd LDConfig (kod endast som reserv eller vid tvetydighet). Varje presenterat event tilldelas ett stort löpnummer i PDF utan ordet Steg eller huvudmodellrubrik. Delmodellens stabila referens visas diskret uppe till höger; fortsättningsindikering endast vid flera sidor med samma löpnummer och stort byggantal för upprepade delmodeller. Små entydiga delmodellsekvenser får visas i inramad callout på monteringssidan med egna lokala nummer, delkvantiteter och monteringsantal per föräldraexemplar. Omslaget anger antal övergripande steg (lokala callout-steg räknas inte där). Intern eventnumrering och byggordning är oförändrade; ingen redundant kumulativ stegmetadata. |
| FR-006 | Must | Returnera verifierad original-PNG (max 1024 × 1024 och 4 MiB) som MCP image-content via artefakt-ID eller exakt avslutat jobb-ID, samt ägarskyddad nedladdningsväg för PNG/PDF/CSV/original. |
| FR-007 | Must | Autentisera via Google-baserat OAuth enligt verifierat referensmönster; intern utvecklingsauth får aldrig exponeras publikt. |
| FR-008 | Must | Använd personliga Modal-konton med kryptering och separat autentiserad inställningssida; inga nycklar i MCP. |
| FR-009 | Must | Köa jobb som behövs för användarens begärda uppgift, inklusive iterativ bildgranskning, utan separat kostnadsbekräftelse; visa status, resultat och säkra fel; hämtning/validering startar inga renderingsjobb. |
| FR-010 | Must | Isolera användare, begränsa resursåtgång, hantera avbrott och undvik automatiska omkörningar med möjlig dubbeldebitering. |
| FR-011 | Must | Ge användaren möjlighet att ladda ned och uttryckligen radera privata modeller, modellversioner och resultat enligt FR-024. |
| FR-012 | Should | Rendera valt byggsteg, flera standardvyer, illustrerad dellista. |
| FR-013 | Could | Fotorealistisk Blender-rendering, interaktiv HTML, GLB. |
| FR-014 | Should | Responsiv privat webbportal med återgång till exakt begärd fil efter Google-inloggning. |
| FR-015 | Must | Återläsa ägarens verifierade original för exakt version direkt som exakt UTF-8 via MCP upp till 64 KiB; större via privat nedladdning. |
| FR-016 | Must | På uttrycklig begäran utfärda en högst 10 minuter giltig signerad nedladdningslänk för en egen modell eller artefakt, utan separat browser-login; kontrollera fortsatt aktiv OAuth-grant och filintegritet vid hämtning. |

| FR-017 | Must | Säkerställ konfigurerad Modal-app (skapa vid behov) före ny begärd jobbreservation och vid dispatch; separat read-only kontroll och explicit provisionering utan compute. Säker fasdiagnostik och oförändrat no-replay-skydd. |

| FR-019 | Must | Logisk privat modell med första immutable version; explicit ny version, monotont nummer, originalhash och valfri kommentar. Ingen namnmatchning eller överskrivning. |
| FR-020 | Must | Jobb binds till exakt versionId och originalhash, resultat till jobb och version. Aldrig äldre versions filer som aktuella, aldrig automatisk generering vid läsning eller upload. |
| FR-021 | Must | MCP och privat portal stöder skapa/lista/läsa modell/version, versionsspecifik hämtning, generering utan separat kostnadsbekräftelse och bekräftad radering. |
| FR-022 | Must | Modellbibliotek med sökning över hela biblioteket, sortering, kort/lista, versionsväljare, senaste tillgängliga filer inom vald version och jobbgrupperad historik. |
| FR-023 | Should | Visa lagrad helmodell-PNG, öppna verifierad PNG/PDF, avgränsad läsbar CSV/JSON/originaltext och verifierad nedladdning. |
| FR-024 | Must | Behåll modeller, versioner och resultat tills explicit radering; behåll kvoter och orphan/staging-GC. Visa modell-/versionsantal och logiska/fysiska bytes. |
| FR-025 | Must | Kontrollerad inkompatibel upgrade med explicit godkänd offline-reset av modell-/jobb-/artefaktdomän, bevarad auth/settings/Modal/rollbindning, fail-closed migrering och backup/restore. H tillåter uttryckligt opt-in till automatisk engångsreset i migrationstransaktionen precis före 009; default av, inga aktiva/osäkra jobb eller andra DB-klienter, aldrig reset av v2. |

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

NFR-008: responsiv, tangentbordsanvändbar serverrenderad portal med fokusmarkering, semantiska etiketter, status inte enbart färg, light/dark och bounded metadata/filvisning. Inga externa frontendresurser, automatiska jobb eller nya Modal-anrop vid navigation.

## CHANGE-001 – målbild, ej implementerad i A
Ägarbeslut 2026-12-07: linjär versionshistorik och modellcentrerad portal, inkompatibelt modell-/MCP-kontrakt tillåtet; gamla modeller/resultat får planeras för rensning vid separat godkänd cutover. [Förändringsspecifikation](change-001-model-library.md), [MCP-målkontrakt](interface-contract.md), AC-012–017. Nya krav är styrande målbild från A; v1-implementation fram till B–G. Ingen faktisk radering, kostnadsauktorisation eller liveacceptansdispens.

**Implementationsstatus CHANGE-001G:** B–F verifierade per steg; G samlad teknisk acceptans verifierad i PR #50. V1 är historisk och stöds inte i v2-kandidaten. Krav FR-019–025/NFR-008 och separat liveacceptans kvar oförändrade.
