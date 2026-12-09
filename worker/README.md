# Worker image (DEV-004)

Use `.github/workflows/ci.yml` and the shared `deploy/build-renderer.sh` / `deploy/test-production.sh` as the build and test recipe. APT dependency image must be built first from the verified package metadata. Worker image uses that base and verifies both locked source files during offline build.

Example (trusted controller, input directory contains model.mpd, output parent writable by UID 10001):
```sh
docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --cpus 2 --memory 2g --memory-swap 2g --pids-limit 128 --tmpfs /tmp:rw,nosuid,nodev,size=512m,mode=1777 -v "$PWD/input:/in:ro" -v "$PWD/output:/out" lego-worker:dev004 all --input /in/model.mpd --output /out/result
```

See docs/dev-004-verification.md for contract, budgets, manifest and verification evidence. Use a new private output parent per job; never mount secrets. Do not trust a successful manifest without validating hashes and allowed names. Destroy sandbox on error or timeout.

Verified in DEV-004 run 46687428568: both cold and warm cache attempts, 10 unit tests, 16 real CLI cases, 27 artifacts in 12 manifests per attempt. PNG/CSV/model metadata byte-identical across attempts; PDF page pixels and extracted text identical, binary PDFs differ. Saturation tests and equivalent Modal isolation remain future acceptance work.

## Trusted Modal I/O (REPAIR-03)
The dispatcher uses fixed binary exec calls to renderer.modal_io rather than Modal's provider-injected filesystem executable. `init` prepares private directories; `receive` accepts 1–8 MiB of stdin into an exclusive 0600 regular file, `input` hashes and seals it, `run` renders as UID/GID 10001, `output` returns bounded file metadata, `read <fixed filename>` streams artifact bytes. No shell, user-controlled path or model text in argv. Same pinned release for controller and worker. Test actual helper in isolated Docker; live provider acceptance separate.
