# IMP-001C – Lättviktigt API med hela LDraw-biblioteket

Utgår från bb5d55d5b36ef8e2b9fda45af2cf57ab1b3403ed, mergad PR #25. IMPROVE; ingen kontraktsändring. Extrahera exakt befintligt dispatcher-bassteg till gemensam runtime. API ärver denna, kopierar hela /opt/ldraw från redan låst och hashverifierat rendererbygge plus exakt __init__.py, core.py och inspect_upload.py. Ingen ny LDraw-hämtning, inget index i detta steg, inga arkivlager i API. Samma absoluta paths, Python 3.12, Node, UID/GID, 0700 private volume, originalbytes, SHA-256, parser, timeout/limits, auth, kvoter och MCP. Gemensam bas behåller python3-venv för oförändrad dispatcher och maximalt lagerdelande; API installerar inte Modal Python SDK. Dispatcher-instruktionerna efter basen är byteidentiska; renderer Dockerfile och programkod ändras inte.

## Test och mätning
CI kör verkliga containers som nonroot med nät av, read-only, cap-drop, fasta minnes-/CPU-budgetar. Jämför hela LDraw-trädet (relativa sökvägar, typer, filmoder, filstorlekar, SHA-256 för alla filbytes, symlinkmål) och exakta preflightmoduler, Python-version, accepterad del-/färgmängd mot renderer. Jämför CLI exitkod och JSON på positiva/negativa fixtures: enkla/modulära MPD, steg/ROTSTEP-fixtures, färgarv, UTF-8/BOM/CRLF, saknade delar/primitive, path traversal, meta, cykler, transform och resursgränser. Oberoende förväntade felkoder och SHA/delantal. Alla befintliga MCP/auth/DB/Compose/renderer/security/release/source-test kvar. Mät API mot B (1329565409 bytes); verifiera dispatcher/renderer oförändrade mätvärden. Fysisk diskvinst är separat från sum-of-image.

## Källåtkomst
Första riktiga build ger faktisk inventering; tidigare baslinje och strikt source-gate bibehålls till verifierad jämförelse. Förväntad OS-inventory samma som B:s granskade dispatcher eftersom samma runtime; godkännande kräver faktiska bytes, paketversioner, notices och scan. Uppdatera exakt API-fingerprint och ändrade build-input Git objects först efter granskning och kör full CI igen. Ingen automatisk hash-acceptans. Ingen merge, release, driftsättning eller Modal. Kvarstående liveacceptans fortfarande uppskjuten till F.

## Candidate results – first CI revision
Actual [DEV-004 run 47765725749](https://github.com/erland/mcp-lego-renderer/actions/runs/47765725749), checkout 0f6c3576e7d226f538f9130490c64f36de289a7d, evidence artifact 16036336152. ZIP SHA-256 independently verified 8c8826183b20816de87cec97813ed465e34b2647adad3bbd685919492860ef3d. Image-size-report.json SHA-256 4d74295db65338417c33b21ea6451f0796b9b39f0f63e5950b02f3b84962b53f. Four other workflows passed. Real production build, complete-tree/preflight equivalence, Compose, MCP/transfer/renderer, scan, notices and comparison passed. Only strict source-access fingerprint gate failed as expected before review.

| Image | IMP-001B bytes | Candidate bytes | OS packages |
|---|---:|---:|---:|
| API | 1329565409 | 839690258 | 113 |
| Dispatcher | 357846579 | 357846579 | 113 |
| Renderer | 1159877841 | 1159877841 | 266 |

API saves 489875151 bytes (36.84%). Installed OS KiB 463634 -> 126892; API 17 -> 13 layers, distinct layers across three 29 -> 31, shared 9 -> 4. Not unique physical disk savings. Full tree 37815 files, 7 directories, 0 symlinks, 548392648 file bytes, tree SHA-256 aa8a80e3acf5bf18cd02a8266cfb94877f35495c9b55bbb50e72cf2f7177e555; 25235 accepted parts and 322 colors, Python 3.12.3; all three module hashes identical. 21/21 positive/negative fixtures with identical exit codes and responses, independent expected results. Source inventory review in deploy/source-access-review.md; 157 API OS rows removed and 4 added already reviewed in dispatcher, retained notice bytes identical. Full source union, dispatcher/renderer inventories and notices, npm and Python inventories unchanged. Trivy MEDIUM/LOW API 152/7, dispatcher 157/8, renderer 284/21; HIGH/CRITICAL zero and npm audit zero. Updated source baseline after evidence review; final full CI required. 
