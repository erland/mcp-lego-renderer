# Supplemental notices – DEV-012A REPAIR-03

These are additional third-party license texts for retention alongside the existing image notice archives. They do not license this repository or grant distribution approval.

| Component | Evidence and scope |
|---|---|
| cbor-extract 2.2.3 / Linux x64 optional binary | LICENSE from signed v2.2.3 tag (commit 872ee4bd0bb7355c0d1d07b3f4503d9ecc545e12, blob 97f48aa82439758947d14d8ea6926a29df9ff678). The actual image already includes the same parent-package MIT copyright/license. Upstream package.json confirms generated platform-package publishing. The exact platform tarball-to-source build provenance is not independently established. |
| modal 0.11.2 | LICENSE from exact js/v0.11.2 tag (commit fce89110c6aa8cb07419ea78e77285690bfa718c, blob d9a10c0d8e868ebf8da0b3dc95bb0be634c34bfe); js/package.json confirms name/version/Apache-2.0. No separate root or js NOTICE in inspected directory listing. Preserve applicable bundled-code notices; not a full transitive audit. |
| pg-types 2.2.0 | Complete MIT text and copyright 2014 Brian M. Carlson in installed README.md, preserved in both image notice archives. |
| pgpass 1.0.6 | Complete MIT text and copyright 2013–2016 Hannes Hörl in installed README.md, preserved in both image notice archives. |
| abstract-logging 2.0.1 | Installed Readme.md and upstream v2.0.1 commit 80dfaef91ee87008f4ed2b6e78921d383bccd406 link to jsumners.mit-license.org. Upstream tag directory has no separate LICENSE. Hosted MIT service's users/jsumners.json (blob ecd7b38c6127119bcf98e6429660d02edf9d5c57) names James Sumners as copyright holder; licenses/MIT.ejs (blob a3eda69a75e6716d336d5f918aa5da345cc43602) contains the MIT template. The live hosted page could not be retrieved; retain its actual rendered text/copyright before external distribution. Do not invent a copyright year. |

Sources:
- https://github.com/kriszyp/cbor-extract/blob/872ee4bd0bb7355c0d1d07b3f4503d9ecc545e12/LICENSE
- https://github.com/modal-labs/modal-client/blob/fce89110c6aa8cb07419ea78e77285690bfa718c/LICENSE
- https://github.com/jsumners/abstract-logging/tree/80dfaef91ee87008f4ed2b6e78921d383bccd406
- https://github.com/remy/mit-license/blob/master/users/jsumners.json
- https://github.com/remy/mit-license/blob/master/licenses/MIT.ejs

Keep these texts and the actual image notices available to recipients with the approved corresponding-source materials. GitHub CI artifacts expire. No new runtime dependency, no code copied from Agent Workspace or Blender Workspace by this step.

DEV-012B-REPAIR: abstract-logging license rekonstrueras vid sourceinsamling från pinned upstream 52b34028e15bfa96c8385d768c5ef82099e9dbfe, med verifierade Git blob-hashar, exakt upphovshavare och MIT-template. Upstream `lib/load-options.js` använder aktuellt år för root-URL, `routes/get.js` renderar copyright-havare/email. Den genererade notice och proveniens läggs i källarkivet (inte en påstådd live-page-capture eller en gissad ursprungsårgång). Övriga fyra granskade gap täcks av tidigare supplemental licenses och de två faktiska MIT-README-texterna; okända gap blockeras.

DEV-012C-REPAIR-04: types-certifi 2021.10.8.3 contains no LICENSE in its installed RECORD. Its installed METADATA identifies typeshed commit 95128e61ec82c2ca8ec32d6c03bd9dad9ab68e65. The supplemental file retains the upstream LICENSE (blob e5833ae4231d68a2cc6878b790199e1d97900b39) from https://github.com/python/typeshed/blob/95128e61ec82c2ca8ec32d6c03bd9dad9ab68e65/LICENSE, including Apache and MIT portions. See deploy/python-source-review.md.
