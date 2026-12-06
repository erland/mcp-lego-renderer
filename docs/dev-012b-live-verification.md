# DEV-012B – liveintegration, delbevis (2026-12-06)

Ägarrapporterade observationer och återgivna faktiska MCP-svar; inte oberoende utförda liveanrop från utvecklingsagenten. Inga personliga identiteter, produktionsdomäner, privata modell-ID, sessionsuppgifter eller Modal-credentials lagras här. Teknisk CI-verifiering av PR #11: samtliga fem workflows godkända på fc436dc74b4acb7bf29728ab554d10562fa0732f, merge 6496925cb212ff77620a77970816493c8ef0f1ea.

| Kontroll | Resultat | Evidens/avgränsning |
|---|---|---|
| Coolify startup, DB migration, HTTPS, Google weblogin | Ägarrapporterad PASS | TLS proxy ready flag behövde sättas; DB_NAME behövde anges |
| Safari form Origin | Ägarrapporterad PASS | Efter PR #11: modal_http_received, modal_verification_finished success 1109 ms, modal_action_finished success, POST 303, GET 200 |
| ChatGPT DCR | Ägarrapporterad PASS | Avslutande / i origin-regel togs bort; inga säkerhetslättnader |
| lego_check_renderer | PASS rapporterad | LDView + ReportLab; contract 1; workerHealth not_checked; renderingAvailable false; jobAdmissionEnabled false; uploadAvailable true |
| lego_modal_status | PASS rapporterad | connected true, verified true, status verified; avläser tidigare verifiering, inte nytt live-RPC |
| lego_get_quota och lego_list_models | PASS rapporterad | 0 modeller och 0 bytes initialt; 100 modeller, 128 MiB source, 256 MiB artifacts, 384 MiB logisk ownergräns; 10 jobb/24h, 1 aktivt; retention 90/30 dagar |
| lego_upload_model | PASS rapporterad | Minimal modell 2 delar, 2 steg, 137 bytes, valid, hasSequence true; SHA-256 lokalt och server matchar |
| lego_get_model och lego_list_models | PASS rapporterad | En lagrad modell, korrekt metadata/hash/byteantal |
| lego_get_quota efter upload | PASS rapporterad | 1 modell, 137 sourcebytes, 0 artifactbytes, 0 jobb |
| Browser-download | Delvis verifierad | ChatGPT embedded browser återgår till Google-login, Safari fungerar enligt ägaren; faktisk nedladdad filhash ännu inte separat redovisad |
| Persistens efter omstart, radering/återställd kvot, andra ägarens liveåtkomst, policyåterkallelse, native file transport | Återstår | Inga påståenden om live-PASS; CI-fall separat |
| Worker/Modal-kedja, PNG, PDF | Inte körd | Admission/dispatch av. Inga debiterbara Modal-jobb. |

Tidigare HTTP 415 vid MCP probe är inte en observerad blockerare efter korrekt redirectkonfiguration. Ingen onödig auth-ombyggnad. DEV-012B-WEB-UI-01 ska verifieras i CI/WebKit och därefter i verklig drift efter ägarens separata release. Testmodell ska behållas för återläsning, omstart och senare uttryckligt godkända jobb. DEV-012B och DEV-012C är inte kompletta.

## Första renderingsförsöket och återläsning, ägarrapporterad

Ägaren uppger att aktiverings-/statuskontroller fungerade och ett uttryckligen beställt iso-jobb 512x512 köades, startades och misslyckades efter 644 ms; `failed`, `terminal`, `RENDER_FAILED`, `artifactIds: []`, 1 jobb/24 h, 0 aktiva, 0 artefaktbytes. Job-worker-loggen i Coolify var tom. Faktisk sandbox-create, image-import, debitering och grundorsak är inte verifierade. Inga automatiska omkörningar. Samma test bekräftar att `lego_get_model_source` returnerade originalets LDraw-text (2 delar, 2 steg), så verktyget har rapporterad liveacceptans; ingen ny implementation behövs. Byte-hash från återhämtad text har inte separat redovisats i detta test. PR #13 fem CI-runs PASS, se work-status; signed-download liveacceptans fortfarande separat.

## Nästa renderingsförsök, ägarrapporterad faslogg

Jobbet 512x512 iso blev failed/terminal, MODEL_TRANSFER_FAILED, 29,211 s, inga artefakter. Faktisk dispatcherlogg visar model_read 10 ms, modal_account 10 ms, modal_client 2 ms, modal_app_ensure 628 ms, sandbox_create 26823 ms, sandbox_init 1153 ms, model_transfer failure 320 ms, sandbox_cleanup success 253 ms, job_finish success. App-provisionering, faktisk sandbox-start, init och bekräftad cleanup är därmed ägarrapporterad PASS; faktisk rendering, PDF och artefakttransport ej verifierade. Inga credentials, ägar-/sandbox-ID eller råa providerfel sparas. Se docs/dev-012c-repair-03.md. Ingen omkörning.
