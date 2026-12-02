#!/usr/bin/env bash
# Exercise release control flow with a fake registry; never call the actual Docker daemon.
set -euo pipefail
cd "$(dirname "$0")/.."
python3 deploy/test-private-package.py
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/project/deploy" "$work/project/worker/output/deployment" "$work/bin"
cp deploy/publish-images.sh deploy/check-pilot-approval.sh "$work/project/deploy/"
# Stub only the real network probe in the shell integration test; its HTTP
# decision logic is independently exercised by test-private-package.py.
cat > "$work/project/deploy/check-private-package.py" <<'PY'
import os,sys
mode = os.environ.get("FAKE_MODE")
role = sys.argv[1].rsplit("-", 1)[-1]
ref = sys.argv[2]
if mode == "public" or (mode in ("later-public","bootstrap-public") and role == "renderer") or (mode == "post-public" and ref.startswith("sha256:")):
    sys.exit(1)
PY
cd "$work/project"
git init -q
git -c user.name=CI -c user.email=ci@example.test commit --allow-empty -qm fixture
export GITHUB_SHA="$(git rev-parse HEAD)" GITHUB_REPOSITORY=erland/mcp-lego-renderer GITHUB_EVENT_NAME=release
export RELEASE_TAG=v0.5.0 RELEASE_REVISION="$GITHUB_SHA" GITHUB_REF=refs/tags/v0.5.0 GITHUB_ACTOR=erland GITHUB_TRIGGERING_ACTOR=erland
export FAKE_MARKERS="$work/markers"
mkdir -p "$FAKE_MARKERS"
export FAKE_LOG="$work/registry.log" FAKE_MODE=normal
export PATH="$work/bin:$PATH"
out=worker/output/deployment
printf '%s\n' '{"status":"PASS"}' > "$out/compose-report.json"
printf '%s\n' '{"renderer_source_sha256":"fixture-renderer","ldraw_sha256":"fixture-library"}' > "$out/renderer-provenance.json"
cat > "$work/bin/docker" <<'SH'
#!/usr/bin/env bash
set -eu
printf '%s\n' "$*" >> "$FAKE_LOG"
if [ "$1 $2" = "image inspect" ]; then
  if [ "$FAKE_MODE" = mismatch ]; then printf "sha256:%064d\n" 9; else printf "sha256:%064d\n" 1; fi
  exit 0
fi
if [ "$1 $2" = "manifest inspect" ]; then
  case "$3" in
    *@sha256:*) exit 0 ;;
    *:pilot-access-check)
      if [ "$FAKE_MODE" = denied-marker ]; then echo "registry timeout" >&2; exit 1; fi
      if [ "$FAKE_MODE" = fresh-denied ] && [ ! -e "$FAKE_MARKERS/${3##*/}" ]; then echo "denied: denied" >&2; exit 1; fi
      if [[ "$FAKE_MODE" = missing-marker || "$FAKE_MODE" = bootstrap-public ]] && [ ! -e "$FAKE_MARKERS/${3##*/}" ]; then echo 'manifest unknown' >&2; exit 1; fi
      exit 0 ;;
  esac
  case "$FAKE_MODE" in
    existing) exit 0 ;;
    denied) echo 'denied' >&2; exit 1 ;;
  esac
  echo 'manifest unknown' >&2; exit 1
fi
if [ "$1" = tag ] || [ "$1" = build ]; then exit 0; fi
if [ "$1" = push ]; then
  if [[ "$2" = *:pilot-access-check ]]; then touch "$FAKE_MARKERS/${2##*/}"; fi
  printf '%s: digest: sha256:%064d size: 123\n' "$2" 1
  exit 0
fi
exit 2
SH
chmod 700 "$work/bin/docker"
mkdir -p "$out/security"
printf '%s\n' '{"status":"NO_HIGH_CRITICAL_REPORTED","highCriticalTotal":0,"images":{"lego-api-dev011":{"imageId":"sha256:0000000000000000000000000000000000000000000000000000000000000001"},"lego-dispatch-dev011":{"imageId":"sha256:0000000000000000000000000000000000000000000000000000000000000001"},"lego-worker-dev004":{"imageId":"sha256:0000000000000000000000000000000000000000000000000000000000000001"}}}' > "$out/security/scan-summary.json"
bash deploy/publish-images.sh
python3 - "$out/release-manifest.json" <<'PY'
import json,sys
m=json.load(open(sys.argv[1]))
assert set(m["images"])=={"api","dispatcher","renderer"}
assert m["releaseScope"] == "owner-private-pilot" and m["anonymousPullDenied"] is True
assert all("@sha256:" in x["digest"] for x in m["images"].values())
assert all(x["tag"].endswith(":"+m["version"]) for x in m["images"].values())
PY
test "$(grep -c '^push ' "$FAKE_LOG")" = 3
for mode in existing denied mismatch public later-public denied-marker; do
  : > "$FAKE_LOG"
  if FAKE_MODE="$mode" bash deploy/publish-images.sh; then exit 1; fi
  if grep -q '^push ' "$FAKE_LOG"; then echo "Unexpected registry push in $mode" >&2; exit 1; fi
done
: > "$FAKE_LOG"
rm -f "$out/release-manifest.json"
if FAKE_MODE=post-public bash deploy/publish-images.sh; then exit 1; fi
test "$(grep -c '^push ' "$FAKE_LOG")" = 1
test ! -e "$out/release-manifest.json"
: > "$FAKE_LOG"
if GITHUB_ACTOR=other bash deploy/publish-images.sh; then exit 1; fi
if GITHUB_TRIGGERING_ACTOR=other bash deploy/publish-images.sh; then exit 1; fi
if RELEASE_REVISION=0000000000000000000000000000000000000000 bash deploy/publish-images.sh; then exit 1; fi
if GITHUB_EVENT_NAME=push bash deploy/publish-images.sh; then exit 1; fi
if RELEASE_TAG=latest bash deploy/publish-images.sh; then exit 1; fi
if GITHUB_EVENT_NAME=workflow_dispatch GITHUB_REF=refs/heads/feature bash deploy/publish-images.sh; then exit 1; fi
test ! -s "$FAKE_LOG"
# Public package during bootstrap: no production payload pushed.
rm -f "$FAKE_MARKERS/"*
: > "$FAKE_LOG"
rm -f "$out/release-manifest.json"
if FAKE_MODE=bootstrap-public bash deploy/publish-images.sh; then exit 1; fi
test "$(grep -c '^push .*:pilot-access-check$' "$FAKE_LOG")" = 3
if grep -q '^push .*:v0.5.0
test ! -e "$out/release-manifest.json"
rm -f "$FAKE_MARKERS/"*
# Missing markers: only inert bootstrap writes precede all three privacy checks.
: > "$FAKE_LOG"
FAKE_MODE=missing-marker GITHUB_EVENT_NAME=workflow_dispatch GITHUB_REF=refs/heads/main GITHUB_SHA=1111111111111111111111111111111111111111 RELEASE_PROJECT_ROOT="$PWD" bash deploy/publish-images.sh
test "$(grep -c '^push .*:pilot-access-check$' "$FAKE_LOG")" = 3
test "$(grep -c '^push .*:v0.5.0$' "$FAKE_LOG")" = 3
rm -f "$FAKE_MARKERS/"*
: > "$FAKE_LOG"
FAKE_MODE=fresh-denied bash deploy/publish-images.sh
test "$(grep -c '^push .*:pilot-access-check$' "$FAKE_LOG")" = 3
test "$(grep -c '^push .*:v0.5.0$' "$FAKE_LOG")" = 3
python3 - "$out/release-manifest.json" "$RELEASE_REVISION" <<'PY'
import json,sys
m=json.load(open(sys.argv[1]))
assert m["version"]=="v0.5.0" and m["revision"]==sys.argv[2]
PY
: > "$FAKE_LOG"
printf '%s\n' '{"status":"REVIEW_REQUIRED","highCriticalTotal":1}' > "$out/security/scan-summary.json"
if bash deploy/publish-images.sh; then exit 1; fi
test ! -s "$FAKE_LOG"
echo 'Owner release/retry, automatic inert bootstrap, private checks, tag version, no overwrite and digest manifest: PASS'
 "$FAKE_LOG"; then echo 'Production push during public bootstrap' >&2; exit 1; fi
test ! -e "$out/release-manifest.json"
rm -f "$FAKE_MARKERS/"*
# Missing markers: only inert bootstrap writes precede all three privacy checks.
: > "$FAKE_LOG"
FAKE_MODE=missing-marker GITHUB_EVENT_NAME=workflow_dispatch GITHUB_REF=refs/heads/main GITHUB_SHA=1111111111111111111111111111111111111111 RELEASE_PROJECT_ROOT="$PWD" bash deploy/publish-images.sh
test "$(grep -c '^push .*:pilot-access-check$' "$FAKE_LOG")" = 3
test "$(grep -c '^push .*:v0.5.0$' "$FAKE_LOG")" = 3
rm -f "$FAKE_MARKERS/"*
: > "$FAKE_LOG"
FAKE_MODE=fresh-denied bash deploy/publish-images.sh
test "$(grep -c '^push .*:pilot-access-check$' "$FAKE_LOG")" = 3
test "$(grep -c '^push .*:v0.5.0$' "$FAKE_LOG")" = 3
python3 - "$out/release-manifest.json" "$RELEASE_REVISION" <<'PY'
import json,sys
m=json.load(open(sys.argv[1]))
assert m["version"]=="v0.5.0" and m["revision"]==sys.argv[2]
PY
: > "$FAKE_LOG"
printf '%s\n' '{"status":"REVIEW_REQUIRED","highCriticalTotal":1}' > "$out/security/scan-summary.json"
if bash deploy/publish-images.sh; then exit 1; fi
test ! -s "$FAKE_LOG"
echo 'Owner release/retry, automatic inert bootstrap, private checks, tag version, no overwrite and digest manifest: PASS'
