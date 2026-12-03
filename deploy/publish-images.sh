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
# All three packages must have a private inert marker before production publication.
# Authenticated marker lookup distinguishes an existing accessible package from
# a missing/ambiguous package. Independently require anonymous access denial.
check_private() {
  local role="$1" reference="$2"
  local package="$repo-$role"
  if [[ "$reference" == sha256:* ]]; then
    docker manifest inspect "$package@$reference" >/dev/null
  else
    docker manifest inspect "$package:$reference" >/dev/null
  fi
  python3 "$script_dir/check-private-package.py" "${package#ghcr.io/}" "$reference"
}
# Bootstrap only an inert scratch image, containing no project code or labels.
# GHCR creates new packages private by default. Some fresh packages report denied;
# only the inert marker may be pushed on that response, never a production image. Existing public packages are
# never changed to private automatically. Require authenticated marker reads
# AND independent anonymous denial for all three before any production push.
marker_dir="$(mktemp -d)"
trap 'rm -rf "$marker_dir"' EXIT
printf 'Private LEGO pilot access check\n' > "$marker_dir/marker.txt"
printf 'FROM scratch\nCOPY marker.txt /pilot-access-check\n' > "$marker_dir/Dockerfile"
for role in api dispatcher renderer; do
  marker="$repo-$role:pilot-access-check"
  if ! docker manifest inspect "$marker" > "$out/marker-check-$role.txt" 2>&1; then
    grep -Eiq 'manifest unknown|name unknown|no such manifest|manifest not found|(^|[[:space:]])denied(:|$)' "$out/marker-check-$role.txt" || {
      echo "Cannot establish marker absence: $role" >&2; exit 1;
    }
    docker build --platform linux/amd64 -t "$marker" "$marker_dir"
    docker push "$marker" > "$out/marker-push-$role.log"
  fi
  check_private "$role" pilot-access-check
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
: > "$out/release-images.tsv"
for role in api dispatcher renderer; do
  image="$repo-$role:$tag"
  check_private "$role" pilot-access-check
  docker tag "${local_image[$role]}" "$image"
  docker push "$image" | tee "$out/push-$role.log"
  digest="$(sed -nE 's/.*digest: (sha256:[a-f0-9]{64}).*/\1/p' "$out/push-$role.log" | tail -1)"
  [[ "$digest" =~ ^sha256:[a-f0-9]{64}$ ]]
  check_private "$role" "$digest"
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
result={"version":tag,"revision":revision,"releaseScope":"owner-private-pilot","anonymousPullDenied":True,"platform":"linux/amd64","images":images,"rendererSourceSha256":p["renderer_source_sha256"],"ldrawSha256":p["ldraw_sha256"],"securityReportSha256":hashlib.sha256((out/"security/scan-summary.json").read_bytes()).hexdigest()}
(out/"release-manifest.json").write_text(json.dumps(result,indent=2)+"\n")
PY
