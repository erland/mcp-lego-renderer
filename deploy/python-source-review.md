# Python dependency/source review — DEV-012C-REPAIR-04

Evidence: [worker run 47671742364](https://github.com/erland/mcp-lego-renderer/actions/runs/47671742364), artifact 15995904728, ZIP SHA-256 9c2d3867513b3edb8b648dda4c4c08d1590fba8b2f969fbb58258c47c7e00d3b. Actual extracted package inventory, installed METADATA/RECORD and notice archive inspected. 37 installed distributions including Ubuntu-seeded pip. 41 Python license/notice files, canonical SHA-256 e44917abe5a00895ccabcb6317513b9698c28610a4c8b1cdef583d741eb87dfc. The only distribution without its own collected license is types-certifi; exact upstream supplemental license retained. Trivy 0.76.2 identified 37 Python packages, 6 findings in Python packages, no HIGH/CRITICAL across all images; npm audit zero findings. This is a technical inventory and attribution review, not a legal opinion or assurance of future availability.

All PyPI packages are pinned to observed versions; exact release references below are constructed from installed metadata and not all independently fetched. pip 24.0 is seeded from Ubuntu python-pip 24.0+dfsg-1ubuntu1.3, with MIT and Ubuntu copyright notices. The four newly installed Ubuntu binary packages use exact source versions in the signed snapshot; two newly introduced source/version pairs:
- [python-pip 24.0+dfsg-1ubuntu1.3](https://launchpad.net/ubuntu/+source/python-pip/24.0+dfsg-1ubuntu1.3), source files and checksums confirmed.
- [setuptools 68.1.2-2ubuntu1.2](https://launchpad.net/ubuntu/+source/setuptools/68.1.2-2ubuntu1.2), source files and checksums confirmed.

| Distribution | Version | Installed declared license / notice | Upstream release |
|---|---|---|---|
| aiohappyeyeballs | 2.7.1 | PSF-2.0 | [release](https://pypi.org/project/aiohappyeyeballs/2.7.1/) |
| aiohttp | 3.14.5 | Apache-2.0 AND MIT | [release](https://pypi.org/project/aiohttp/3.14.5/) |
| aiosignal | 1.4.0 | Apache-2.0 | [release](https://pypi.org/project/aiosignal/1.4.0/) |
| annotated-doc | 0.0.7 | MIT | [release](https://pypi.org/project/annotated-doc/0.0.7/) |
| annotated-types | 0.8.0 | MIT | [release](https://pypi.org/project/annotated-types/0.8.0/) |
| anyio | 4.16.0 | MIT | [release](https://pypi.org/project/anyio/4.16.0/) |
| attrs | 26.1.0 | MIT | [release](https://pypi.org/project/attrs/26.1.0/) |
| cbor2 | 6.3.0 | MIT | [release](https://pypi.org/project/cbor2/6.3.0/) |
| certifi | 2026.11.20 | MPL-2.0 | [release](https://pypi.org/project/certifi/2026.11.20/) |
| click | 8.5.1 | BSD-3-Clause | [release](https://pypi.org/project/click/8.5.1/) |
| frozenlist | 1.8.0 | Apache-2.0 | [release](https://pypi.org/project/frozenlist/1.8.0/) |
| grpclib | 0.4.9 | BSD-3-Clause | [release](https://pypi.org/project/grpclib/0.4.9/) |
| h2 | 4.4.1 | MIT | [release](https://pypi.org/project/h2/4.4.1/) |
| hpack | 4.2.0 | MIT | [release](https://pypi.org/project/hpack/4.2.0/) |
| hyperframe | 6.1.0 | MIT | [release](https://pypi.org/project/hyperframe/6.1.0/) |
| idna | 3.21 | BSD-3-Clause | [release](https://pypi.org/project/idna/3.21/) |
| markdown-it-py | 4.3.0 | MIT | [release](https://pypi.org/project/markdown-it-py/4.3.0/) |
| mdurl | 0.1.2 | MIT | [release](https://pypi.org/project/mdurl/0.1.2/) |
| modal | 1.4.1 | Apache-2.0 | [release](https://pypi.org/project/modal/1.4.1/) |
| multidict | 7.2.1 | Apache-2.0 | [release](https://pypi.org/project/multidict/7.2.1/) |
| propcache | 0.5.4 | Apache-2.0 | [release](https://pypi.org/project/propcache/0.5.4/) |
| protobuf | 6.33.6 | BSD-3-Clause | [release](https://pypi.org/project/protobuf/6.33.6/) |
| pydantic | 2.14.4 | MIT | [release](https://pypi.org/project/pydantic/2.14.4/) |
| pydantic-core | 2.50.5 | MIT | [release](https://pypi.org/project/pydantic-core/2.50.5/) |
| pygments | 2.21.0 | BSD-2-Clause | [release](https://pypi.org/project/pygments/2.21.0/) |
| rich | 15.0.0 | MIT | [release](https://pypi.org/project/rich/15.0.0/) |
| shellingham | 1.5.4 | ISC | [release](https://pypi.org/project/shellingham/1.5.4/) |
| synchronicity | 0.12.7 | Apache-2.0 | [release](https://pypi.org/project/synchronicity/0.12.7/) |
| toml | 0.10.2 | MIT | [release](https://pypi.org/project/toml/0.10.2/) |
| typer | 0.29.3 | MIT | [release](https://pypi.org/project/typer/0.29.3/) |
| types-certifi | 2021.10.8.3 | Apache-2.0 (supplemental upstream LICENSE) | [release](https://pypi.org/project/types-certifi/2021.10.8.3/) |
| types-toml | 0.10.8.20260518 | Apache-2.0 | [release](https://pypi.org/project/types-toml/0.10.8.20260518/) |
| typing-extensions | 4.16.0 | PSF-2.0 | [release](https://pypi.org/project/typing-extensions/4.16.0/) |
| typing-inspection | 0.4.5 | MIT | [release](https://pypi.org/project/typing-inspection/0.4.5/) |
| watchfiles | 1.3.0 | MIT | [release](https://pypi.org/project/watchfiles/1.3.0/) |
| yarl | 1.25.1 | Apache-2.0 | [release](https://pypi.org/project/yarl/1.25.1/) |

Certifi is MPL-2.0: exact source distribution is available at [PyPI release 2026.11.20](https://pypi.org/project/certifi/2026.11.20/#files), sdist SHA-256 af1cb240a8133f105aa52684a3a3258339d7f2fd0bd4e2812698ff5cf5588c4e, publisher commit [bf6a4859116b0cba96673893e394298bbe529b1f](https://github.com/certifi/python-certifi/tree/bf6a4859116b0cba96673893e394298bbe529b1f), independently confirmed. Inform recipients of source availability and preserve license. No changes to certifi. For types-certifi use [exact source commit](https://github.com/python/typeshed/tree/95128e61ec82c2ca8ec32d6c03bd9dad9ab68e65/stubs/certifi) from wheel metadata, with supplemental LICENSE. Other packages primarily permissive; retain actual packaged notices and any vendor notices, e.g. aiohttp llhttp MIT, markdown-it and yarl/propcache NOTICE. Do not remove installed attributions. Python installation report is captured for exact wheel URLs/hashes; version lock does not yet enforce download hashes. The release gate binds installed inventory and canonical notice fingerprints. Independent verification of all wheel hashes and recipient access remains a release review obligation; no automated source archives, no authorization to publish by this record alone.
