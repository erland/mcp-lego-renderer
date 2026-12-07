# Source access for the current reviewed dependency set

This record applies only to the dependency fingerprints in source-access-baseline.json.
The actual installed source inventories for the three images in release run 47556819927
matched the previously verified 179 source/version pairs (178 Ubuntu sources and LDView).
LDView, Node, LDraw inputs and build/dependency locks are verified by the release control.

## Distribution and access
- Ubuntu: exact source/version records are linked to Launchpad and the pinned Ubuntu
  snapshots in THIRD-PARTY-SOURCES.md. The historical glibc source uses its own snapshot.
- Node: exact official distribution, signed checksums and source release.
- npm: exact lock, installed package notices, supplemental notices and registry references.
- LDView: exact upstream commit, source tree and packaging/build instructions.
- LDraw: original data and attribution in the images, upstream license and archive hash.

The existing published [corresponding-source materials](https://github.com/erland/mcp-lego-renderer/releases/tag/v0.5.2)
also cover this unchanged dependency set. This is supplementary recipient access, not
a CI/release input. Retain the materials for every binary they cover for the period
required by the applicable licenses; do not delete the archive while those binaries
are distributed. The owner must review actual recipient access, completeness (including
patches/build scripts), LGPL relinking and applicable notices before publishing. If
upstream access alone does not meet the relevant license terms, retain or arrange
adequate access; do not assume that a link is sufficient. No new automated archive
generation is permitted. An unresolved access or license issue blocks distribution.

This technical record documents known source locations and historical evidence, not
a legal opinion or a claim that upstream has made a new retention commitment.
For changed dependencies update this record and the matching fingerprints through
review. See docs/private-pilot-release.md and deploy/third-party.md.

## DEV-012C-REPAIR-04
The dispatcher adds Python 1.4.1 Modal SDK dependencies. Actual CI run 47671742364 observed 180 source/version pairs including LDView; dispatcher adds python-pip and setuptools source versions relative to its previous dependency set. See [Python review](python-source-review.md) for exact installed package versions, notice evidence, source links, types-certifi supplemental notice and Certifi MPL source. The old published materials cover only their original versions. Keep new Python source references and actual installed notice evidence with the next release; owner review remains mandatory.

## IMP-001B – removal-only dispatcher review (2026-12-07)
Actual previous IMP-001A evidence: artifact 16012489331, ZIP SHA-256 eae3288f4931e3c4f895681997a7b8bfc771c9dabd8c1e1982a1784ad6beed8b. Candidate [run 47758245187](https://github.com/erland/mcp-lego-renderer/actions/runs/47758245187), checkout 33f19c5b469d03b69f9814d4cff87e20fec220b3, artifact 16032484086, ZIP SHA-256 28f3235ca0114e08f92932031b43352f7b3b885c7e792d4dcfd00c9444f15255. Downloaded both ZIPs and compared actual complete TSV inventories, coverage records, and dispatcher notices by path and bytes. Previous fingerprints matched committed baseline. Dispatcher 269 -> 113 binary rows; 156 removed, zero additions or version/source changes. Candidate exact inventory SHA-256 c8a4f20665f593c664282b405af7b70abea6485be29748cd3dcb5f38f99fff32. API/worker inventory bytes unchanged, full union remains 180 source/version pairs including LDView; no new upstream source locations/versions. All candidate dispatcher notice paths are a subset of previous, with every retained notice byte-identical; no missing OS copyrights. npm package and unmatched scanner-entry coverage equal in all three images. Python package JSON and 41 Python notice fingerprints byte-identical; previous Python review applies. Existing Node input unchanged. Trivy HIGH/CRITICAL zero and npm audit zero in candidate scan. Update exact dispatcher inventory fingerprint and only changed reviewed build-input Git objects; no bypass, no automatic approval of unknown future inventory. The minor smoke guard tightening only fails earlier if forbidden executable exists and does not change image contents. Rerun full CI with updated baseline; owner recipient-access review remains required before distribution. No new source archive, publication, or provider execution.

## IMP-001C – shared-runtime API review (2026-12-07)
Independently downloaded and hashed previous approved IMP-001B evidence artifact 16033271998 (ZIP SHA-256 2068a72d05cb2a3df3ffc63287f852ec1ec1c121375936efd7b82ce15f21663b) and candidate [run 47765725749](https://github.com/erland/mcp-lego-renderer/actions/runs/47765725749), checkout 0f6c3576e7d226f538f9130490c64f36de289a7d, artifact 16036336152 (ZIP SHA-256 8c8826183b20816de87cec97813ed465e34b2647adad3bbd685919492860ef3d). Compared complete source TSV rows and SHA-256 of every notice archive file by path. API 266 -> 113 OS binary rows: 157 removed, four additions already present at exactly the same binary/source versions in the approved dispatcher: python3-pip-whl 24.0+dfsg-1ubuntu1.3, python3-setuptools-whl 68.1.2-2ubuntu1.2, python3-venv 3.12.3-0ubuntu2.1, python3.12-venv 3.12.3-1ubuntu0.17. No new system-wide source versions. Candidate API inventory SHA-256 c8a4f20665f593c664282b405af7b70abea6485be29748cd3dcb5f38f99fff32 equals approved dispatcher. API notice paths 650 -> 497: 157 removed, four new OS copyright notices byte-identical to corresponding prior dispatcher notices, all retained notices byte-identical. Dispatcher/renderer exact inventory and every notice path/content unchanged. Full source union 180 pairs and digest unchanged. npm coverage, unmatched entries, prior Python inventory and canonical notice fingerprints unchanged. No missing OS copyrights. Actual candidate scan HIGH/CRITICAL zero, npm audit all zero; MEDIUM/LOW findings remain. Complete LDraw tree and three preflight modules identical to locked renderer, including library license files. No new source or package license obligations identified by this technical comparison; owner recipient-access review remains required. Update only reviewed API fingerprint and changed build-input git objects. Existing source/security gates remain strict; full CI rerun required. No release, deploy, publication or compute.

## IMP-001D – derived validation index review (2026-12-07)
Independently downloaded and hashed approved IMP-001C evidence artifact 16037371362 (ZIP SHA-256 a9ba077298adcedfa43fa35b64c72ae42993765d5af4672a4ebbceb0c241a487) and candidate [run 47770338005](https://github.com/erland/mcp-lego-renderer/actions/runs/47770338005), checkout 32b7b0fd7607fde971fb00a1d6d1296cf070d2d9, artifact 16038690263 (ZIP SHA-256 253bda0ceedff3c24bf3b961d969167a48b0b5c766a7b44863d282e247c2d120). Actual source TSVs and coverage JSON are byte-identical across all images; source union and Python package/notice inventories unchanged. Compared every path and SHA-256 of notice bytes from the three actual tar archives: API 497, dispatcher 645, renderer 288, no added/removed/changed entries. OS package rows, inputs and all 21 preflight fixture outputs are identical to the approved baseline. Full LDraw remains in the renderer; API retains exact CAlicense.txt, CAlicense4.txt, CAreadme.txt, Readme.txt and LDConfig.ldr and a derived canonical name/color/primitive index (396960 bytes, SHA-256 6f22c2fcb35d292600ef9772922e49b78b86492a0292b49a73ac2d967aa14ae3). The original locked archive SHA and existing upstream source/license references remain applicable; no new dependencies or source versions. Candidate security scan NO_HIGH_CRITICAL_REPORTED. No automatic approval of new dependencies or license exceptions. Keep all inventory fingerprints unchanged, update only reviewed changed build-file Git objects and add the three new API generator/loader/adapter source objects to the existing strict baseline. Full CI rerun required. Owner recipient-access obligations remain; no release, deployment, publication or compute.
