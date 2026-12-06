# PDF-leverans via MCP – bedömning 2026-12-06

## Beslut (historiskt, DEV-012B-WEB-UI-01)
Ingen ny PDF-transport i DEV-012B-WEB-UI-01. Befintligt lego_get_instructions_pdf verifierar redan publicerade PDF-bytes och returnerar privat downloadPath. Webbläsarflödet förbättras för PDF såväl som andra artefakter. Inga publika signed URLs, inga uppladdningar till externa file hosts, inga nya beroenden eller kostnader.

## Alternativ
| Väg | Bedömning |
|---|---|
| MCP embedded resource med application/pdf och base64 blob | Protokollet stöder binary embedded resources, men det bevisar inte att ChatGPT visar dem som nedladdningsbar original-PDF. Kräver faktisk klientacceptans och begränsning av responsstorlek. |
| MCP resource_link | Pekare, inte filbytes. Klienten måste kunna hämta ägarbunden resurs; länk får inte bära credentials. |
| MCP Apps UI med filhantering | Host-/featureberoende UI-bridge; OpenAI dokumenterar uploadFile/selectFiles/getFileDownloadUrl för stödda fil-ID. Kräver separat UI/filhanteringskontrakt, inte en allmän garanti för att serverns PDF blir en ChatGPT-fil. |
| Base64 som text till modellen | Avråds: stort kontextutrymme, osäker byte-exakt rekonstruktion, risk för onödig spridning av privata bytes. |
| Privat browser-download | Befintlig verifierad serverväg, liten respons, inga bearer-token i URL. Förstahandsval tills bättre klientfunktion verifierats. |

Källor: [MCP Python SDK – Media](https://py.sdk.modelcontextprotocol.io/servers/media/), [MCP Go SDK – Server](https://go.sdk.modelcontextprotocol.io/server/), [OpenAI Plugins reference](https://developers.openai.com/plugins/reference), [OpenAI UI and file handling](https://developers.openai.com/plugins/build/chatgpt-ui). Granskade 2026-12-06. MCP Apps docs beskriver [binary resource download](https://apps.extensions.modelcontextprotocol.io/api/classes/app.App.html), men det är inte ett faktiskt livebevis i ChatGPT.

## Eventuellt nästa separat försök
Efter DEV-012C:s uttryckligen godkända PDF-jobb: använd en redan lagrad verifierad liten PDF (ingen ny jobbkostnad), prova en begränsad binary-resource-output i en separat testimplementation; jämför filens byteantal och SHA-256 efter faktisk nedladdning i ChatGPT. Om stöd saknas, behåll privat portal. Ingen förändring av auth, cookie, scope eller ägarisolering. Inte ett releasekrav i denna PR.

## Reviderat beslut – DEV-012B-DOWNLOAD-01

Efter jämförelse med Agent Workspace ([artifact-handoff.md](https://github.com/erland/agent-workspace/blob/c973c46c9bea62fdb953233b8c8230d789d352fc/docs/artifact-handoff.md), [artifact-download.ts](https://github.com/erland/agent-workspace/blob/c973c46c9bea62fdb953233b8c8230d789d352fc/src/artifact/artifact-download.ts)) och Blender Workspace DEV-052/057 valde ägaren en explicit signerad kortlivad download-capability. Nytt gemensamt lego_get_download_link(kind,id) för PDF, PNG, CSV, JSON och original. Inga permanenta shares och ingen binär PDF i MCP-kontext. Den tidigare preferensen för enbart cookie-bunden länk utökas därför med detta godkända undantag. Befintlig lego_get_instructions_pdf och privata portalvägar kvarstår. Faktisk ChatGPT-liveacceptans av länk krävs efter separat release; proxyloggar måste vara redigerade eller avstängda. Se ADR-014.
