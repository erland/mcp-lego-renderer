#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Only this script, called by the protected release job, pushes packages.
: "${GITHUB_REPOSITORY:?}" "${GITHUB_SHA:?}" "${GITHUB_REF_NAME:?}" "${GITHUB_EVENT_NAME:?}"
test "$GITHUB_EVENT_NAME" = release
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
tag="$GITHUB_REF_NAME"
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?$ ]]
test "$tag" = "$(cat VERSION)"
repo="ghcr.io/$(printf '%s' "$GITHUB_REPOSITORY" | tr '[:upper:]' '[:lower:]')"
out=worker/output/deployment
test -s "$out/compose-report.json"
test -s "$out/renderer-provenance.json"
test -s "$out/security/scan-summary.json"
python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); assert d["status"]=="NO_HIGH_CRITICAL_REPORTED" and d["highCriticalTotal"]==0' "$out/security/scan-summary.json"
python3 - "$out/compose-report.json" <<'PY'
import json,sys
assert json.load(open(sys.argv[1]))["status"]=="PASS"
PY
declare -A local_image=([api]=lego-api:dev011 [dispatcher]=lego-dispatch:dev011 [renderer]=lego-worker:dev004)
# Refuse to publish a different local image than the one scanned.
for role in api dispatcher renderer; do
  local_name="${local_image[$role]}"
  actual="$(docker image inspect "$local_name" --format '{{.Id}}')"
  python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); assert d["images"][sys.argv[2]]["imageId"]==sys.argv[3], "Unscanned image"' "$out/security/scan-summary.json" "${local_name/:/-}" "$actual"
done
# Check all version tags before writing anything. Existing release tags cannot be overwritten.
# Unknown package/manifest is expected for a first publication; other registry errors fail closed.
for role in api dispatcher renderer; do
  image="$repo-$role:$tag"
  if docker manifest inspect "$image" > "$out/manifest-check-$role.txt" 2>&1; then
    echo "Version tag already exists: $role" >&2; exit 1
  fi
  grep -Eiq 'manifest unknown|name unknown|no such manifest|manifest not found' "$out/manifest-check-$role.txt" || {
    echo "Could not establish that release tag is unused: $role" >&2; exit 1;
  }
done
: > "$out/release-images.tsv"
for role in api dispatcher renderer; do
  image="$repo-$role:$tag"
  docker tag "${local_image[$role]}" "$image"
  docker push "$image" | tee "$out/push-$role.log"
  digest="$(sed -nE 's/.*digest: (sha256:[a-f0-9]{64}).*/\1/p' "$out/push-$role.log" | tail -1)"
  [[ "$digest" =~ ^sha256:[a-f0-9]{64}$ ]]
  docker manifest inspect "$repo-$role@$digest" >/dev/null
  printf '%s\t%s\t%s\n' "$role" "$image" "$repo-$role@$digest" >> "$out/release-images.tsv"
done
python3 - "$out" "$tag" "$GITHUB_SHA" <<'PY'
import hashlib,json,pathlib,sys
out=pathlib.Path(sys.argv[1]); tag=sys.argv[2]; revision=sys.argv[3]
images={}
for line in (out/"release-images.tsv").read_text().splitlines():
    role,tagged,digest=line.split("\t")
    images[role]={"tag":tagged,"digest":digest}
assert set(images)=={"api","dispatcher","renderer"}
p=json.loads((out/"renderer-provenance.json").read_text())
result={"version":tag,"revision":revision,"platform":"linux/amd64","images":images,"rendererSourceSha256":p["renderer_source_sha256"],"ldrawSha256":p["ldraw_sha256"],"securityReportSha256":hashlib.sha256((out/"security/scan-summary.json").read_bytes()).hexdigest()}
(out/"release-manifest.json").write_text(json.dumps(result,indent=2)+"\n")
PY
