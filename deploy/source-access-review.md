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
