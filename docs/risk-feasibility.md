# Risker och genomförbarhet
| Risk | Prioritet | Åtgärd/gate |
|---|---|---|
| LDView fungerar inte headless på vald Linux-image | Hög | DEV-001 verklig PNG, pinna dependencies, testa Xvfb/OSMesa; alternativ först efter dokumenterad blockerare |
| LPub3D CLI kräver GUI/state eller saknar tillförlitlig export | Hög | DEV-002: LPub3D misslyckades; ADR-002-reservlösning LDView + ReportLab verifierad. LPub3D är inte ett runtime-beroende. |
| Renderad bild avviker från Studio | Hög | fixtures med rotation, submodel, inherited color, transparent parts; jämför Studio manuellt före pilot |
| Byggsteg saknas i nuvarande builder | Hög | tydlig BUILD_SEQUENCE_REQUIRED, ingen automatisk omordning; separat builder-utveckling efter PoC |
| Obetrodda MPD/meta/referenser | Hög | strict parser, normalisering, read-only bibliotek, CPU/bytes/time caps, sandbox utan nät |
| SSRF via native file | Hög | IP-pinning/egress, redirects, privata/special-IP, bytegräns, total deadline |
| Fel ägare eller dubbeldebitering | Hög | OAuth scope/owner, claim, idempotens, ingen auto-retry, cancellation/recovery |
| ChatGPT visar inte faktiska image blocks eller filvärden | Hög | real client acceptance med små PNG och native fil; text och autentiserad webblänk fallback |
| Licens/attribution | Medel | granska LDraw library metadata/licens och renderers distribution; käll-ZIP saknar identifierad LICENSE |
| Stor PDF/CPU-tid | Medel | mät baseline på ~100 delar, cap output/steps, återanvänd part thumbnails, cache per ägare/job |
| Överdesign genom hela Blender Workspace | Medel | Linjär immutable historik enligt CHANGE-001, ingen CAD-redigering, branching/merge eller generell workspace |
| Auth/deployment regressions | Hög | riktiga HTTP/OAuth tests, separat DB, live login före release |

## CHANGE-001 – risker
| Risk | Prioritet | Åtgärd |
|---|---|---|
| Fel version eller ägare | Hög | Komposit-FK, RLS, explicit versionId, transaktions-/cross-owner-test AC-012/013 |
| Oavsiktlig destruktiv upgrade | Hög | Migration stoppar på legacy rows; separat explicit offline-reset, backup/restore, disponibel CI AC-017 |
| Gamla jobb/länkar efter reset/restore | Hög | Admission/dispatch av, provider-cleanup, no-replay, nya UUID, v2 capabilityversion, restore-fence |
| Diskfyllnad utan TTL | Hög | Befintliga kvoter/reserv, bounded versionsantal, explicit delete och orphan-GC AC-016 |
| Preview XSS/läckage/dyr läsning | Hög | Owner, hash/type/size, CSP, escaped text, bounded query/read AC-015 |
| Äldre resultat visas som aktuell version | Hög | Versionbegränsad latest query, provenance/placeholder AC-014 |
| F2 skjuts upp | Medel | Avgränsade steg, återuppta obligatorisk live-gate efter G |
