# Worker image (DEV-004)

Use CI workflow dev004-worker.yml as reproducible build recipe. APT dependency image must be built first from the verified package metadata. Worker image uses that base and verifies both locked source files during offline build.

Example (trusted controller, input directory contains model.mpd, output parent writable by UID 10001):
```sh
docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --cpus 2 --memory 2g --memory-swap 2g --pids-limit 128 --tmpfs /tmp:rw,nosuid,nodev,size=512m,mode=1777 -v "$PWD/input:/in:ro" -v "$PWD/output:/out" lego-worker:dev004 all --input /in/model.mpd --output /out/result
```

See docs/dev-004-verification.md for contract, budgets, manifest and verification evidence. Use a new private output parent per job; never mount secrets. Do not trust a successful manifest without validating hashes and allowed names. Destroy sandbox on error or timeout.

Verified in DEV-004 run 46687428568: both cold and warm cache attempts, 10 unit tests, 16 real CLI cases, 27 artifacts in 12 manifests per attempt. PNG/CSV/model metadata byte-identical across attempts; PDF page pixels and extracted text identical, binary PDFs differ. Saturation tests and equivalent Modal isolation remain future acceptance work.
