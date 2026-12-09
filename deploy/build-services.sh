#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out="$PWD/worker/output/deployment"
mkdir -p "$out"
revision="$(git rev-parse HEAD)"
docker image inspect lego-worker:dev004 >/dev/null
docker image inspect lego-worker-deps:dev004 >/dev/null
# API and dispatcher share the minimal runtime; API copies a verified compact LDraw index. No secret build args.
docker build --platform linux/amd64 --target api -f service/Dockerfile --build-arg RELEASE_REVISION="$revision" --label "org.opencontainers.image.revision=$revision" --label "org.opencontainers.image.source=https://github.com/erland/mcp-lego-renderer" -t lego-api:dev011 . 2>&1 | tee "$out/api-build.log"
docker build --platform linux/amd64 --target dispatcher -f service/Dockerfile --build-arg RELEASE_REVISION="$revision" --label "org.opencontainers.image.revision=$revision" --label "org.opencontainers.image.source=https://github.com/erland/mcp-lego-renderer" -t lego-dispatch:dev011 . 2>&1 | tee "$out/dispatcher-build.log"
for image in lego-api:dev011 lego-dispatch:dev011 lego-worker:dev004; do
  test "$(docker image inspect "$image" --format '{{.Config.User}}')" = '10001:10001'
  test "$(docker image inspect "$image" --format '{{.Architecture}}')" = amd64
  # Verify the actual final images, including inherited base packages.
  for pkg in libc6 libc-bin; do
    test "$(docker run --rm --network none --entrypoint dpkg-query "$image" -W -f='${Version}' "$pkg")" = '2.39-0ubuntu8.13'
  done
  if [[ "$image" == lego-worker:dev004 ]]; then
    test "$(docker run --rm --network none --entrypoint dpkg-query "$image" -W -f='${Version}' libdbus-1-3)" = '1.14.10-4ubuntu4.2'
  fi
  docker image inspect "$image" --format '{{.RepoTags}} {{.Id}} {{.Architecture}} {{.Config.User}} {{.Size}}' >> "$out/image-identities.txt"
  docker run --rm --network none --entrypoint dpkg-query "$image" -W > "$out/$(echo "$image" | tr ':' '-').packages.txt"
  docker run --rm --network none --entrypoint dpkg-query "$image" -W -f='${binary:Package}\t${Version}\t${source:Package}\t${source:Version}\n' > "$out/$(echo "$image" | tr ':' '-').sources.tsv"
done
for image in lego-api:dev011 lego-dispatch:dev011; do
  docker run --rm --network none "$image" --input-type=module -e 'import assert from "node:assert/strict"; import fs from "node:fs"; assert.equal(process.getuid(),10001); assert.equal(process.getgid(),10001); assert.equal(process.version,"v22.23.1"); assert.ok(!fs.existsSync("node_modules/typescript")); assert.ok(!process.env.MODAL_CREDENTIAL_ENCRYPTION_KEY); assert.ok(!process.env.DATABASE_URL); assert.ok(!process.env.GOOGLE_CLIENT_SECRET); await import("modal"); console.log("nonroot, production modules, no baked secrets: PASS");' | tee -a "$out/image-smoke.log"
done
# Evidence for the new dependency review. Do not treat installed packages as reviewed.
docker run --rm --network none --entrypoint /opt/modal/bin/python lego-dispatch:dev011 -m pip list --format=json > "$out/dispatcher-python-packages.json"
docker run --rm --network none --entrypoint cat lego-dispatch:dev011 /srv/lego/modal-install-report.json > "$out/dispatcher-python-install-report.json"
docker run --rm --network none --entrypoint /opt/modal/bin/python lego-dispatch:dev011 -m pip check | tee "$out/dispatcher-python-check.log"
# Inspect the actual runtime image, not just its Dockerfile. No credentials or compute.
docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --entrypoint sh lego-dispatch:dev011 -ec '
  test ! -e /opt/ldraw; test ! -e /app/renderer; test ! -e /usr/bin/LDView
  if command -v npm >/dev/null || command -v Xvfb >/dev/null; then exit 1; fi
  dpkg-query -W -f="\${binary:Package}\\n"
' > "$out/dispatcher-runtime-packages.txt"
if grep -Ei '^(ldview|libqt[56]|qt[56]|libllvm|mesa|libgl[0-9x]|libegl|libopengl|libglapi|xvfb|xauth|python3-reportlab|python3-pil|poppler|libpoppler)' "$out/dispatcher-runtime-packages.txt"; then
  echo 'Unexpected renderer package in dispatcher' >&2; exit 1
fi
docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --entrypoint /opt/modal/bin/python lego-dispatch:dev011 -I -B -c 'import ssl,sys,modal; from modal.stream_type import StreamType; from importlib.metadata import version; assert sys.version_info[:2]==(3,12); assert version("modal")=="1.4.1"; assert ssl.create_default_context().cert_store_stats()["x509_ca"]>0; print("Python Modal SDK and TLS trust: PASS")' | tee -a "$out/image-smoke.log"
docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --entrypoint /opt/modal/bin/python lego-dispatch:dev011 -I -B -u /srv/lego/modal_controller.py /tmp </dev/null | python3 -c 'import json,sys; assert [json.loads(line) for line in sys.stdin]==[{"cleanup":True}]; print("Offline controller EOF cleanup: PASS")' | tee -a "$out/image-smoke.log"
# Fail closed on accidental renderer/SDK dependencies in the actual API.
docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --entrypoint sh lego-api:dev011 -ec '
  test -s /opt/ldraw/validation-index.json; test -s /opt/ldraw/LDConfig.ldr
  test ! -e /opt/ldraw/parts; test ! -e /opt/ldraw/p
  test ! -e /opt/modal; test ! -e /app/renderer/worker.py
  if command -v npm >/dev/null || command -v Xvfb >/dev/null; then exit 1; fi
  dpkg-query -W -f="\${binary:Package}\\n"
' > "$out/api-runtime-packages.txt"
if grep -Ei '^(ldview|libqt[56]|qt[56]|libllvm|mesa|libgl[0-9x]|libegl|libopengl|libglapi|xvfb|xauth|python3-reportlab|python3-pil|poppler|libpoppler)' "$out/api-runtime-packages.txt"; then
  echo 'Unexpected renderer package in API' >&2; exit 1
fi
python3 deploy/test-api-preflight.py | tee "$out/api-preflight-equivalence.log"
docker run --rm -i --network none --entrypoint python3 lego-api:dev011 -I -B /app/renderer/inspect_upload.py /opt/ldraw < pdf-poc/fixtures/instructions.mpd | tee "$out/api-preflight.json"
python3 - "$out/api-preflight.json" <<'PY'
import json,sys
data=json.load(open(sys.argv[1]))
assert data["parts"]==4 and data["hasSequence"] is True
PY
docker run --rm --network none --entrypoint python3 lego-worker:dev004 -c 'import json;from renderer.cli import provenance;print(json.dumps(provenance(),sort_keys=True))' > "$out/renderer-provenance.json"
