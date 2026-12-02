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
| Överdesign genom hela Blender Workspace | Medel | ingen projekt-/revision-/modellredigering, selektiv återanvändning |
| Auth/deployment regressions | Hög | riktiga HTTP/OAuth tests, separat DB, live login före release |
