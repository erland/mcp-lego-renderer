#!/usr/bin/env bash
set -euo pipefail
script_dir="$(cd "$(dirname "$0")" && pwd)"
cd "${RELEASE_PROJECT_ROOT:-$script_dir/..}"
# Only this script, called by the protected release job, pushes packages.
bash "$script_dir/check-pilot-approval.sh"
test "$(git rev-parse HEAD)" = "$RELEASE_REVISION"
tag="$RELEASE_TAG"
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
# Check all version tags before writing production data. Existing release tags cannot be overwritten.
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
if [[ "${1:-}" = --preflight ]]; then
  echo 'All image IDs scanned; version tags unused'
  exit 0
fi
[[ "$#" = 0 ]]
# All corresponding source and actual notices must already be public release
# assets, verified by digest, before any production image can be published.
python3 "$script_dir/public-source.py" verify "$out/public-source-index.json" "$out/security/scan-summary.json" "$RELEASE_REVISION" "$RELEASE_TAG"
: > "$out/release-images.tsv"
for role in api dispatcher renderer; do
  image="$repo-$role:$tag"
  docker tag "${local_image[$role]}" "$image"
  docker push "$image" | tee "$out/push-$role.log"
  digest="$(sed -nE 's/.*digest: (sha256:[a-f0-9]{64}).*/\1/p' "$out/push-$role.log" | tail -1)"
  [[ "$digest" =~ ^sha256:[a-f0-9]{64}$ ]]
  # Verify the exact remote manifest and its config digest (local image ID),
  # both by version tag and by the immutable returned digest.
  for ref in "$image" "$repo-$role@$digest"; do
    docker manifest inspect --verbose "$ref" > "$out/remote-$role.json"
    python3 - "$out/remote-$role.json" "$digest" "$(docker image inspect "${local_image[$role]}" --format '{{.Id}}')" <<'PY'
import json,sys
m=json.load(open(sys.argv[1]))
assert m["Descriptor"]["digest"]==sys.argv[2], "Registry digest mismatch"
manifest=m.get("SchemaV2Manifest") or m.get("OCIManifest")
assert manifest and manifest["config"]["digest"]==sys.argv[3], "Registry image differs from scanned image"
PY
  done
  printf '%s\t%s\t%s\n' "$role" "$image" "$repo-$role@$digest" >> "$out/release-images.tsv"
done
python3 - "$out" "$tag" "$RELEASE_REVISION" <<'PY'
import hashlib,json,pathlib,sys
out=pathlib.Path(sys.argv[1]); tag=sys.argv[2]; revision=sys.argv[3]
images={}
for line in (out/"release-images.tsv").read_text().splitlines():
    role,tagged,digest=line.split("\t")
    images[role]={"tag":tagged,"digest":digest}
assert set(images)=={"api","dispatcher","renderer"}
p=json.loads((out/"renderer-provenance.json").read_text())
result={"version":tag,"revision":revision,"releaseScope":"public-images","platform":"linux/amd64","images":images,"rendererSourceSha256":p["renderer_source_sha256"],"ldrawSha256":p["ldraw_sha256"],"securityReportSha256":hashlib.sha256((out/"security/scan-summary.json").read_bytes()).hexdigest(),"publicSourceIndexSha256":hashlib.sha256((out/"public-source-index.json").read_bytes()).hexdigest()}
(out/"release-manifest.json").write_text(json.dumps(result,indent=2)+"\n")
PY
