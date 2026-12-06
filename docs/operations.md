# Drift och underhåll

Se [driftsättningsrunbook](deployment.md) för migrationsgrind, backup/restore, nyckelrotation och recovery. Se installation.md för första privata pilot.

## Hälsa och felsökning
- /healthz är liveness, /readyz kontrollerar API:s DB-pool, storage capacity och aktuell policy-epoch. 503 vid drift-/policyfel. Verifiera exakt Host och HTTPS. Migration måste vara exit 0 och API healthy. Första release, image pull, TLS och Coolify behöver verklig live-verifiering.
- OAuth login_failed: kontrollera Google verified e-post, aktuell allowlist, Google consent/test audience och exakt Google callback. MCP invalid_request: kontrollera ChatGPT redirect, metadata issuer/resource, PKCE/registration. Koppla om klienten efter policyändring. Ingen wildcard eller no-auth som genväg.
- Storage cap: kontrollera separat persistent mount, uid/gid 10001, mode 0700, faktiskt statfs; ingen ökning av cap för att råka använda root-disk. Inga filer får delas mellan ägare.
- Job admission disabled: förväntat före live Modal-acceptans. Jobbkö ska inte aktiveras för felsökning av inloggning.
- Vid denied GHCR pull: rätt package visibility, repository Actions access, classic read:packages och deployment-server registry login. Vid release deny/manifest ambiguous, avbryt och undersök; ingen overwrite eller latest. 
- Exponerade endpoints för OAuth metadata/registration och health är avsiktligt offentliga. Fastify har pilotnivå global rate guard/persistent registration cap; extern rate/connection limiting, loggredaktion, egressregler, DNS/IPv6 och verklig proxy/TLS behöver verifieras före bredare drift. En API-instans. 
- Vid fel i auth-/storage-/DB-grind, stäng admission/dispatch och ta tjänsten ur trafik. Exponera inte debugfel eller secrets.

## Ändra vem som har åtkomst
1. Stäng admission, dränera/cancel jobb; verifiera att alla tidigare sandboxes och outstanding create-operationer är avslutade. Stoppa dispatcher och samtliga API-repliker. 
2. Uppdatera GOOGLE_ALLOWED_EMAILS och/eller OAUTH_ALLOWED_REDIRECT_URIS, återskapa API med ny miljö (inte vanlig restart). Båda listor måste vara icke-tomma. Vid akut total avstängning, stoppa tjänsten eller blockera ingress; tom lista hindrar startup.
3. Vid första start efter migration 007 eller ändring av normaliserade listor återkallas alla webbsessioner och OAuth grants, koder, consent och flöden atomiskt. Oförändrad lista bevarar dem. Alla användare behöver logga in igen vid ändring; data och owner IDs finns kvar. Epoch-fence förhindrar att gamla repliker fortsätter autentisera eller utfärda credentials. Använd aldrig rollback till API utan epoch-skydd. In-flight requests och redan beställda jobb återkallas inte genom denna auth-ändring; därför stopp/dränering först. 
4. Verifiera gammal cookie och gammalt bearer/refresh-token avvisas, borttagen användare nekas ny Google-login och kvarvarande användare kan logga in igen. Återläggning återaktiverar inte gamla sessions. Återaktivera inte dispatcher förrän separat godkänd.
5. Ingen garanterad momentan spärr vid ändring i Coolify innan container återskapats. Policyhash är inte ett anonymiseringsskydd för gissningsbara email-listor; DB access begränsad.

## Restore och återkallelse
Följ deployment.md. Efter offline restore med stoppade API/worker, verifiera current provider cleanup, kör restore-fence. Som offline DB-admin i återställd databas:
    BEGIN;
    DELETE FROM lego_auth.sessions;
    DELETE FROM lego_auth.codes;
    DELETE FROM lego_auth.flows;
    UPDATE lego_auth.grants SET revoked_at=now() WHERE revoked_at IS NULL;
    DELETE FROM lego_auth.policy;
    COMMIT;

Consent cascade, gamla grant receipts kvar, ny policy-epoch vid start med aktuell allowlist. Kör först efter migration 007 och verifiera rätt återställd DB; använd aldrig auth-admin i runtime. Säkerställ att inget äldre API körs. Vid incident rotera signing key/credentials, återkalla externa provider tokens separat och bedöm återställda Modal-konton. Bekräfta att gamla jobb inte återköas. Testa auth efter restore; ingen produktionstest utförd i DEV-012A.

## Felsök browserformulär och Modal

- HTML-dokument med formulär har `Referrer-Policy: strict-origin`; andra svar `no-referrer`. Safari ska generera exakt `Origin: PUBLIC_ORIGIN` vid vanlig form-POST, aldrig `null`. Kontrollera aktuell image-version och att proxyn inte skriver över policyn. Avaktivera inte CSRF eller origin/host-kontroll. Ett curl-POST utan session ger avsiktligt 403.
- MCP-loggen har JSON-händelser `http_denied` (host/origin_null/origin_mismatch/origin_missing/session/csrf), `http_response` (fast route label, status, durationMs; lyckade health-probes undantas), `modal_http_received`, `modal_action_started` och `modal_action_finished`. En utebliven response-händelse efter mottaget POST kan indikera avbruten anslutning; jämför proxy och containerstatus. Ingen rå URL, query, body, headers, cookies, användaridentitet, token eller secret skrivs i diagnostiken. Håll även proxyloggar redigerade.
- `modal_verification_started`/`modal_verification_finished` visar isolerad child-verifiering (success, timeout, spawn_failed, stdin_failed, child_failed); `child_failed` skiljer inte ogiltig token från nät-/SDK-fel. `MODAL_VERIFICATION_FAILED` betyder misslyckad verifiering; `MODAL_OPERATION_FAILED` är oväntat serverfel utanför verifieringen. Dela endast fasta felkoder/händelser, aldrig credentials eller råa SDK-fel. SDK och 10 s RPC-/15 s child-timeout är oförändrade. Kontoverifiering är read-only; håll admission och dispatch av före separat livegodkännande.

## Privat nedladdning från ChatGPT

Öppna länken i Safari/extern webbläsare om den inbyggda ChatGPT-webbläsaren inte behåller Google-sessionen (ägaren observerade detta i pilot). Browsernavigation utan session initierar inloggning och återgår till samma privata fil. En utebliven session efter callback ger en tydlig 401-sida med möjlighet att försöka igen, inte en automatisk loginloop. Cookie-attribut ändras inte. API-anrop utan webbsession får fortsatt 401; fel ägare och okänd fil ger samma 404. Läs originalmodell direkt med lego_get_model_source (max 64 KiB, jämför sourceSha256/sourceBytes). PDF och större filer hämtas fortfarande via autentiserad webbnedladdning. Vid delning av loggar ska inga fil-ID, identiteter, cookies eller credentials inkluderas; fasta download-route templates används.

## Signerade nedladdningar (DEV-012B-DOWNLOAD-01)

Vid uttrycklig begäran, använd lego_get_download_link(kind,id). Länken kan användas utan Google-session i ChatGPT:s browser, även för PDF/PNG/CSV/MPD. Den är en hemlig, återanvändbar bearer-capability i högst tio minuter; den som får länken kan hämta exakt fil. Förnya med nytt MCP-anrop efter utgång, ingen omrendering. Grant-revocation, policybyte (inklusive A→B→A), radering och signing-key-rotation stoppar framtida hämtningar; inte redan nedladdade kopior. Privat portal och text-/image-content oförändrade. Applikationen loggar endast fast /download/signed-route, aldrig query, token eller URL. **Före aktivering i drift:** säkerställ att Coolify/Traefik, eventuell CDN, tracing/APM och andra accessloggar inte sparar query eller full URL (inaktivera accesslogg för tjänsten eller använd verifierad redaktion). Bekräfta med en engångsfixture och kontrollera endast att token inte förekommer, kopiera inte länk eller logs till ärenden. Browserhistorik och ChatGPT-konversation kan behålla länken även efter expiry; håll giltighetstiden kort och dela den inte. No-store/no-referrer/noindex minskar oavsiktlig spridning, men ersätter inte loggredaktion. Ingen ny miljövariabel eller DB-migration.

## Första livefelet och DEV-012C-REPAIR-01

Ägaren rapporterade ett första 512x512 iso-renderingsjobb: köat, running, failed/terminal RENDER_FAILED efter 644 ms, inga artefakter, activeJobs=0 och tom worker-logg. Detta bevisar inte att Modal-sandbox skapades. Källkod före reparation visar att SDK-fel omvandlades till generisk kod utan diagnostik. Appen måste redan finnas i samma Modal workspace/default environment; app-lookup (createIfMissing:false) sker före sandbox create. Nytt verktyg lego_check_modal_app gör endast detta read-only API-anrop med personliga credentials i isolerad subprocess. Kör det före nya betalda jobb. Om det misslyckas: kontrollera appens namn och miljö, rätt workspace, credentials och nätåtkomst; kontrollen skapar inte appen eller importerar image. Om appen faktiskt saknas, skapa den uttryckligen i rätt Modal workspace enligt Modal SDK App.lookup eller använd befintlig godkänd app; ingen sandbox behövs för själva lookup. Byt inte globalt till createIfMissing:true eller höj timeout utan evidens.

Workerlogg: lego_dispatcher_started/stopped, lego_job_claimed, lego_job_stage (stage/outcome/durationMs/code/jobId) och lego_job_finished. Filtrera på jobb-ID; `modal_app_lookup` är skild från `image_reference` (lokal SDK-referens, inte bevis på lyckad pull), `sandbox_create`, `sandbox_init`, `model_transfer`, `rendering`, `artifact_collection`, `sandbox_cleanup`, `artifact_publication` och `job_finish`. RENDER_FAILED efter start är fortfarande inte rå feltext. Om sandbox-create/terminate är osäker, NEEDS_RECOVERY kvar och manuell verifiering krävs, aldrig automatisk retry. Diagnostik ska inte logga URL/credentials/owner IDs/sandbox IDs eller providertext. Historiska jobb får ingen retroaktiv fasdiagnostik. Efter CI och separat release: låt admission=0, dispatch=0, kör lego_check_modal_app och lego_get_model_source på befintlig modell, kontrollera proxyloggar. Aktivera först efter appkontroll och explicit nytt kostnadsgodkännande. Migrering 008 sker genom ordinarie migrate; ta backup och stoppa äldre worker före versionsbyte. Äldre release kan inte starta mot utökad migrationshistorik utan återställning; följ backup/rollback-guiden.

### DEV-012C-REPAIR-02: app saknas

Ersätter tidigare manuella appkravet. Efter godkänd release/deploy, kör `lego_ensure_modal_app({confirmCreate:true})` med uttrycklig ägarbegäran, därefter `lego_check_modal_app`. Båda kan köras med admission/dispatch av. Ensure kan skapa en konfigurerad Modal-app men ingen compute. Om MODAL_APP_UNAVAILABLE kvarstår, kontrollera workspace/default environment, rättigheter och nät; inga automatiska försök med andra konton/namn. Nya uttryckligen godkända jobb säkerställer appen före reservation och i dispatcher (`modal_app_ensure`). Befintlig app återanvänds. Status/credential-test oförändrat read-only. Appskapande i sig är inte bevis på lyckad image-import eller rendering. Inga automatiska betalda retries.

### DEV-012C-REPAIR-03: modellöverföring

Ägarrapporterad faslogg från nästa livejobb: app ensure 628 ms, sandbox create 26823 ms, init 1153 ms, model_transfer failure 320 ms, cleanup success 253 ms, terminal failed/0 artefakter. LDView startades inte. Koden byter från SDK filesystem helper till betrodd binary exec-helper för input och output. Exakt tidigare SDK-fel/behörighetsfel kan inte bevisas från gamla loggen. Ingen timeoutökning, nätöppning, ny sandbox eller fallback. Efter CI/release/deploy måste API, dispatcher och worker manifest matcha samma revision; prova en enda ny godkänd rendering med ny idempotency key (det gamla jobbet återkörs aldrig). Vid fel kontrollera nya `model_write`, `model_verify`, `artifact_read` loggar och cleanup. Förväntad success på write/verify innebär verifierad originalhash; först faktisk PNG och dess hash bevisar rendering. Ingen ny migration/konfigurationsvariabel.
