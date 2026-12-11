#!/usr/bin/env bash
# Shared production verification: no rebuild of the renderer, no registry writes or scan.
set -euo pipefail
verification_start=$SECONDS
cd "$(dirname "$0")/.."
renderer_id="$(docker image inspect lego-worker:dev004 --format '{{.Id}}')"
test "$renderer_id" = "$(cat worker/output/image-id.txt)"
docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --tmpfs /tmp:rw,nosuid,nodev,size=512m,mode=1777 -v "$PWD/tests:/app/tests:ro" -v "$PWD/pdf-poc/fixtures:/app/pdf-poc/fixtures:ro" --entrypoint python3 lego-worker:dev004 -m unittest discover -s tests/worker -v 2>&1 | tee worker/output/unit-tests.log
mkdir -p worker/output/core
mounts=(-v "$PWD/renderer:/src/renderer:ro" -v "$PWD/tests:/src/tests:ro" -v "$PWD/pdf-poc/fixtures:/src/pdf-poc/fixtures:ro")
docker run --rm --network none --user "$(id -u):$(id -g)" -e HOME=/tmp -e PYTHONDONTWRITEBYTECODE=1 -w /src "${mounts[@]}" --entrypoint python3 lego-worker:dev004 -m unittest discover -s tests/core -v 2>&1 | tee worker/output/core/unit-tests.log
docker run --rm --network none --user "$(id -u):$(id -g)" -e HOME=/tmp -e PYTHONDONTWRITEBYTECODE=1 -e PYTHONPATH=/src -w /src "${mounts[@]}" -v "$PWD/worker/output/core:/out" --entrypoint python3 lego-worker:dev004 /src/tests/core/linux_regression.py /out 2>&1 | tee worker/output/core/integration.log
test -s worker/output/core/report.json
test -s worker/output/core/instructions.pdf
# CHANGE-002B: real single-view presentation regression using the same production image.
mkdir -p worker/output/instruction-presentation
docker run --rm --network none --user "$(id -u):$(id -g)" -e HOME=/tmp -e PYTHONDONTWRITEBYTECODE=1 -e PYTHONPATH=/src -w /src "${mounts[@]}" -v "$PWD/worker/output/instruction-presentation:/out" --entrypoint python3 lego-worker:dev004 /src/tests/core/instruction_presentation_baseline.py /out 2>&1 | tee worker/output/instruction-presentation/integration.log
test -s worker/output/instruction-presentation/report.json
# Selected production edge style: bounded real material regression (no experiment matrix).
mkdir -p worker/output/edge-colour-regression
docker run --rm --network none --user "$(id -u):$(id -g)" -e HOME=/tmp -e PYTHONDONTWRITEBYTECODE=1 -e PYTHONPATH=/src -w /src "${mounts[@]}" -v "$PWD/worker/output/edge-colour-regression:/out" --entrypoint python3 lego-worker:dev004 /src/tests/core/edge_colour_regression.py /out 2>&1 | tee worker/output/edge-colour-regression/integration.log
test -s worker/output/edge-colour-regression/report.json
# CHANGE-002B-REV3: exact DEV-013C builder export, same offline production image.
mkdir -p worker/output/borg-regression
docker run --rm --network none --user "$(id -u):$(id -g)" -e HOME=/tmp -e PYTHONDONTWRITEBYTECODE=1 -e PYTHONPATH=/src -w /src "${mounts[@]}" -v "$PWD/worker/output/borg-regression:/out" --entrypoint python3 lego-worker:dev004 /src/tests/core/borg_instruction_regression.py /out 2>&1 | tee worker/output/borg-regression/integration.log
test -s worker/output/borg-regression/report.json
test -s worker/output/borg-regression/instructions.pdf
# CHANGE-002E: close the real nested/multi-page inventory and fallback coverage gaps.
mkdir -p worker/output/nested-acceptance
docker run --rm --network none --user "$(id -u):$(id -g)" -e HOME=/tmp -e PYTHONDONTWRITEBYTECODE=1 -e PYTHONPATH=/src -w /src "${mounts[@]}" -v "$PWD/worker/output/nested-acceptance:/out" --entrypoint python3 lego-worker:dev004 /src/tests/core/nested_acceptance_regression.py /out 2>&1 | tee worker/output/nested-acceptance/integration.log
test -s worker/output/nested-acceptance/report.json
test -s worker/output/nested-acceptance/instructions.pdf
# CHANGE-003: actual repeated three-step inline callout and separate-layout comparison.
mkdir -p worker/output/callout-regression
docker run --rm --network none --user "$(id -u):$(id -g)" -e HOME=/tmp -e PYTHONDONTWRITEBYTECODE=1 -e PYTHONPATH=/src -w /src "${mounts[@]}" -v "$PWD/worker/output/callout-regression:/out" --entrypoint python3 lego-worker:dev004 /src/tests/core/callout_regression.py /out 2>&1 | tee worker/output/callout-regression/integration.log
test -s worker/output/callout-regression/report.json
test -s worker/output/callout-regression/instructions.pdf
# CHANGE-004: real wheel shortcut highlighting and underside view in PDF.
mkdir -p worker/output/racer-presentation
docker run --rm --network none --user "$(id -u):$(id -g)" -e HOME=/tmp -e PYTHONDONTWRITEBYTECODE=1 -e PYTHONPATH=/src -w /src "${mounts[@]}" -v "$PWD/worker/output/racer-presentation:/out" --entrypoint python3 lego-worker:dev004 /src/tests/core/racer_presentation_regression.py /out 2>&1 | tee worker/output/racer-presentation/integration.log
test -s worker/output/racer-presentation/report.json
test -s worker/output/racer-presentation/instructions.pdf
python3 tests/worker/linux_regression.py worker/output/cli 2>&1 | tee worker/output/integration.log
test -s worker/output/cli/report.json
# Real worker outputs are used by transfer and dispatch integration tests.
(
  lib=$(mktemp -d)
  trap 'rm -rf "$lib"' EXIT
  echo "5aa29ab0e89f8956922eb3ccee8bdc98b99c1b51f2766ca3419315b9ad210241  poc/inputs/complete.zip" | sha256sum -c -
  unzip -q poc/inputs/complete.zip -d "$lib"
  export LEGO_LDRAW_DIR="$lib/ldraw"
  export LEGO_INSPECT_SCRIPT="$PWD/renderer/inspect_upload.py"
  export TEST_WORKER_RESULT="$PWD/worker/output/cli/all/result"
  export TEST_TRANSFER_REPORT="$PWD/worker/output/transfer-report.json"
  test -s "$TEST_WORKER_RESULT/manifest.json"
  cd service
  npm ci --ignore-scripts --no-audit --no-fund
  node tests/provision-ci.mjs
  npm run build
  node --test --test-reporter=spec tests/transfer.integration.mjs 2>&1 | tee ../worker/output/transfer-tests.log
  test -s "$TEST_TRANSFER_REPORT"
  export TEST_DISPATCH_REPORT="$PWD/../worker/output/dispatch-report.json"
  node --test --test-reporter=spec tests/dispatch.integration.mjs 2>&1 | tee ../worker/output/dispatch-tests.log
  test -s "$TEST_DISPATCH_REPORT"
)
for script in deploy/*.sh; do bash -n "$script"; done
bash deploy/test-release-source.sh
bash deploy/test-release.sh
bash deploy/test-compose-config.sh
python3 -B deploy/test-scan-published.py
bash deploy/build-services.sh
test "$renderer_id" = "$(docker image inspect lego-worker:dev004 --format '{{.Id}}')"
out=worker/output/deployment
for image in lego-api:dev011 lego-dispatch:dev011 lego-worker:dev004; do
  printf '%s\t%s\n' "$image" "$(docker image inspect "$image" --format '{{.Id}}')"
done > "$out/tested-images.tsv"
bash deploy/smoke-compose.sh
test -s "$out/compose-report.json"
while IFS=$'\t' read -r image id; do
  test "$(docker image inspect "$image" --format '{{.Id}}')" = "$id"
done < "$out/tested-images.tsv"

# Test-only raster caches are not deliverables. Keep them on any failure above;
# successful runs retain PDFs, representative/CLI PNGs, logs and JSON evidence.
for cache in core/renders instruction-presentation/renders borg-regression/renders edge-colour-regression/renders nested-acceptance/renders callout-regression/renders racer-presentation/renders; do
  find "worker/output/$cache" -maxdepth 1 -type f -name '*.png' -delete
done
printf 'PRODUCTION_VERIFICATION_SECONDS=%s\n' "$((SECONDS-verification_start))"
