# Renderer core (DEV-003)

Use the library from a private worker, not directly from an MCP client. No CLI, service, network or job dispatcher is introduced here. The original bytes remain the caller's responsibility; the validated result carries their SHA-256. All snapshots are regenerated from typed physical placements and do not contain uploaded comments, commands, embedded definitions or submodel names.

```python
from renderer import Library, Limits, preflight
from renderer.adapters import LDView, instructions
from pathlib import Path

library = Library.load('/opt/ldraw') # trusted hash-pinned official library only
model = preflight(Path('model.mpd').read_bytes(), library)
backend = LDView(library, '/private/job/renders')
backend.render(model.parts) # final-model PNG
instructions(model, backend, '/private/job/instructions.pdf') # requires actual steps
```

The caller must provide a private sandbox with networking disabled, fixed official library and job quotas. `LDView` invokes a fixed executable and argument set, uses fresh temporary directories, checks PNG structure, dimensions and margins and caches identical renders within a job. It accepts internal typed references only; it is not an untrusted public API. The PDF adapter consumes the same manifest and uses searchable labels, page splitting, physical-part icons and subassembly icons. CHANGE-002B REV2 uses one cumulative model image per step page, with optional magenta edges on newly installed physical refs (trusted official LDConfig aliases preserve face colour and material suffixes). Internal EdgeThickness=2 applies to all edge lines in the marked render; the original camera and original unmarked fallback are retained. No uploaded colour definitions are accepted. Marking is best effort, not proof of visibility. REV3 and CHANGE-002B are verified complete by the larger borg-100 offline regression (CI 48395144409, 50 pages, 42/42 partial steps show marker response, documented occlusion limits); see docs/change-002b-rev3-regression.md. PDF is staged before publication. No claim of mechanical buildability. DEV-004 adds the production CLI, job-level memory/output limits and manifest publication.

## Supported dialect and semantics

- UTF-8 LDR and MPD with type-1 placements only, explicit rigid proper transforms (no scale/shear/mirror). MPD names are safe case-insensitive ASCII basenames with `.ldr`/`.mpd`; embedded `.dat`, absolute paths, path separators, URL references, custom geometry, texture and arbitrary meta commands are rejected. Non-executable comments/header metadata and the three legacy fixture LPub page markers are discarded, never passed through. Unknown `!` commands and known stateful directives are rejected; other plain type-0 comments are stripped. More Studio-specific metadata may need explicit allowlist decisions.
- Direct part references must exist in the trusted official `parts/` index and avoid primitive-name collisions. The locked library's own internal geometry/references are trusted, not reparsed from user input. BOM counts each official library part reference once after submodel expansion, not physical decomposition of an official shortcut/assembly or alias normalization.
- Color 16 inherits the enclosing placement's color; root default 7 can be supplied explicitly. Type-1 color 24 is rejected, consistent with LDraw format; the trusted library's edge-color geometry remains LDView's responsibility. Only LDConfig palette codes; custom and direct RGB colors are not supported.
- STEP terminates a nonempty addition; a trailing group is implicit final step. Empty steps are not materialized. ROTSTEP updates the current step view; without additions it changes the next view. REL uses the default matrix, ADD the current matrix, ABS the specified matrix, END resets. Euler order Rx·Ry·Rz as documented in MLCad 2.0; default presentation angles 30°,45°,0°. The math is unit-tested; actual LDView views were visually accepted for both CI fixtures (REL, ABS and ADD; END reset unit-tested), not exact parity for every external editor. No inferred building order: each referenced subassembly's given steps are shown before its first installation. CHANGE-002C groups only exactly equivalent local sequences (including recursive child identities), labels the total build quantity and per-copy steps, and references the representative subassembly ID at each parent installation. Different sequences stay separate. Original expanded events and BOM remain unchanged; CHANGE-002C verified complete (CI 48405172765, actual 34-page borg and 12-page small PDFs reviewed). Without multiple nonempty steps in any reachable model, PDF fails with BUILD_SEQUENCE_REQUIRED, but final rendering is permitted.
- Initial limits: 8 MiB, 100000 lines, 4096 characters per line, 500 models, depth 32, 10000 expanded part refs, 200 expanded events, 200000 cumulative/icon part refs, coordinates ≤1000000 LDU. Candidate adapter limits 500 rendered images, 400 pages, 300 s rendering budget and 128–2048 px. Full process/resource isolation and output quota remain DEV-004.

## Verification

From the repository root:

```sh
python -m unittest discover -s tests/core -v
```

Parser tests use a synthetic part index, layout tests use intentionally fake images. They are **not** real 3D-render tests. Real gate: `.github/workflows/ci.yml` builds the production renderer once and runs core and worker unit tests plus `tests/core/linux_regression.py` and `tests/worker/linux_regression.py` using `deploy/test-production.sh`. Uploads actual PDFs, representative/CLI PNGs, manifests and logs; historical page previews were reviewed in prior runs. CHANGE-002B-CLEANUP removes one-off experiments and full-page preview images from CI, keeps the actual small/borg PDF regressions and selected-style material regression. Test-only raster caches are pruned on success after verification; on failure they remain available. Warm PDF copies are discarded only after byte equality. See docs/change-002b-cleanup.md. PDF source images use the verified 1000x800 size; other sizes require real regression in DEV-004. Subassembly labels should distinguish parent placement colour from actual component colours. No new container registry/cache infrastructure in this step.

References: [LDraw file format](https://www.ldraw.org/article/218.html), [MLCad extensions, section 6.1](https://mlcad.lm-software.com/Specification_V2.0.pdf), [LDView command-line preferences](https://trevorsandy.github.io/lpub3d/assets/docs/ldview/Help.html).

CHANGE-002D compact layout: one assembly view per panel; two consecutive simple same-instance steps may share A4, with fixed minimum image box, distinct headings and clear copy quantity. Larger/installation/multi-chunk steps retain full page. Two-column 12-entry inventory, complete wrapped names and exact pre-render page budget. Model name on cover remains generic (no trusted title metadata in current render contract). CHANGE-002D verified complete (CI 48452941258, actual PDFs reviewed, all 184 ordered image placements pixel-identical before/after).

CHANGE-002D2: Swedish is the default PDF language, English available only as an internal adapter option. Thin vector frames around step part icons; larger local step number; official English LDConfig name with numeric code (code fallback when unavailable or exceptionally long), regardless of PDF language. Display part identifiers without .dat but retain variant suffixes; mounts use the existing group ID. Original source, render/manifest/CSV contracts, page plan and raster placement unchanged. CHANGE-002D2 verified complete (CI 48458741410, actual Swedish PDFs with English colour names, all 184 ordered image placements pixel- and position-identical before/after).

CHANGE-002D2 REV2: owner simplifies labels to bold quantity, part identifier and English colour name; code only for unavailable, ambiguous or excessively long names. Mount label quantity plus group ID. No redundant step subtitle; chunk indicator only when a step spans multiple pages; prominent total-copy quantity retained. Frames fit actual wrapped labels, images and page plan unchanged. REV2 verified complete in CI 48463126280 and actual PDF review: 67 fitted frames, 184 pixel/position-identical image placements, unchanged page plan and physical BOM.

CHANGE-002D3: display-only global step numbers 1..len(shown), bare large numbers, discreet subassembly reference at top right (under copy total if repeated), same number on every chunk, cover counts presented steps. Original internal step IDs, local views, mounts, frames, raster positions, page plan, BOM/CSV and renderer contracts unchanged. CI/PDF review pending.

D3 initial actual PDF review: number semantics and image/frame identity PASS; compact lower number nearly touches divider. Both compact header baselines lowered 6 pt; new actual PDF spacing assertion. D3 verified COMPLETE in CI 48480201146 and corrected PDF review: 6.46 pt margin on all 21 compact pages, unchanged page plan, all 184 image placements, frames and physical BOM.

CHANGE-002D3 REV2: normal all-new and successful marker captions are omitted from PDF; both fallback warnings remain, internal marker statuses and rendering unchanged. Same geometry and page plan. REV2 COMPLETE in CI 48482139732 and actual PDF review: 67 routine captions removed, all remaining text/geometry and 184 image placements identical, both fallback warnings verified by unit/adapter drawing tests.

CHANGE-002E: existing production offline gates plus a bounded real nested/repeated/mixed-colour, multi-chunk/multi-inventory-page regression and controlled fallback PDF using cached original LDView images. No renderer/runtime changes. CHANGE-002E COMPLETE on CI 48490509187 with 8 actual PDFs/76 pages, 60 distinct pages visually reviewed; old PDFs pixel-identical to main and new nested/fallback regression PASS. Source/BOM preserved, documented A/B comparison and limitations. Separate owner decision required for live acceptance.

CHANGE-003: bounded automatic inline leaf subassembly callouts on a unique single-group mounting page, using original representative panels and existing raster requests. Up to 6 physical parts and 3 local steps, one fitting physical group per step; copy quantity per parent and global coverage checked. All other subassemblies separate. Cover counts global steps; original event IDs and BOM unchanged. Pending full CI and actual PDF review.
