#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out="$PWD/worker/output/deployment"
mkdir -p "$out"
revision="$(git rev-parse HEAD)"
docker image inspect lego-worker:dev004 >/dev/null
docker image inspect lego-worker-deps:dev004 >/dev/null
# Build from the tested renderer layer and pinned Node base. No environment secrets are build args.
docker build --platform linux/amd64 --target api -f service/Dockerfile --build-arg RELEASE_REVISION="$revision" --label "org.opencontainers.image.revision=$revision" --label "org.opencontainers.image.source=https://github.com/erland/mcp-lego-renderer" -t lego-api:dev011 . 2>&1 | tee "$out/api-build.log"
docker build --platform linux/amd64 --target dispatcher -f service/Dockerfile --build-arg RELEASE_REVISION="$revision" --label "org.opencontainers.image.revision=$revision" --label "org.opencontainers.image.source=https://github.com/erland/mcp-lego-renderer" -t lego-dispatch:dev011 . 2>&1 | tee "$out/dispatcher-build.log"
for image in lego-api:dev011 lego-dispatch:dev011 lego-worker:dev004; do
  test "$(docker image inspect "$image" --format '{{.Config.User}}')" = '10001:10001'
  test "$(docker image inspect "$image" --format '{{.Architecture}}')" = amd64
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
docker run --rm --network none --entrypoint sh lego-dispatch:dev011 -ec 'test ! -e /opt/ldraw; ! command -v npm; ! dpkg-query -W ldview-qt5 2>/dev/null' | tee -a "$out/image-smoke.log"
docker run --rm -i --network none --entrypoint python3 lego-api:dev011 -I -B /app/renderer/inspect_upload.py /opt/ldraw < pdf-poc/fixtures/instructions.mpd | tee "$out/api-preflight.json"
python3 - "$out/api-preflight.json" <<'PY'
import json,sys
data=json.load(open(sys.argv[1]))
assert data["parts"]==4 and data["hasSequence"] is True
PY
docker run --rm --network none --entrypoint python3 lego-worker:dev004 -c 'import json;from renderer.cli import provenance;print(json.dumps(provenance(),sort_keys=True))' > "$out/renderer-provenance.json"
