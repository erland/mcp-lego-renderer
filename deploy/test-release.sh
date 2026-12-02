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
if mode == "public" or (mode == "later-public" and role == "renderer") or (mode == "post-public" and ref.startswith("sha256:")):
    sys.exit(1)
PY
cp VERSION "$work/project/"
cd "$work/project"
git init -q
git -c user.name=CI -c user.email=ci@example.test commit --allow-empty -qm fixture
export GITHUB_SHA="$(git rev-parse HEAD)" GITHUB_REPOSITORY=example/lego-fixture GITHUB_REF_NAME="$(cat VERSION)" GITHUB_EVENT_NAME=release
export LEGO_RELEASE_SCOPE=owner-private-pilot LEGO_PILOT_APPROVED=1 LEGO_PILOT_APPROVED_REVISION="$GITHUB_SHA"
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
    *:pilot-access-check) if [ "$FAKE_MODE" = missing-marker ]; then exit 1; fi; exit 0 ;;
  esac
  case "$FAKE_MODE" in
    existing) exit 0 ;;
    denied) echo 'denied' >&2; exit 1 ;;
  esac
  echo 'manifest unknown' >&2; exit 1
fi
if [ "$1" = tag ]; then exit 0; fi
if [ "$1" = push ]; then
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
for mode in existing denied mismatch public later-public missing-marker; do
  : > "$FAKE_LOG"
  if FAKE_MODE="$mode" bash deploy/publish-images.sh; then exit 1; fi
  ! grep -q '^push ' "$FAKE_LOG"
done
: > "$FAKE_LOG"
rm -f "$out/release-manifest.json"
if FAKE_MODE=post-public bash deploy/publish-images.sh; then exit 1; fi
test "$(grep -c '^push ' "$FAKE_LOG")" = 1
test ! -e "$out/release-manifest.json"
: > "$FAKE_LOG"
if LEGO_PILOT_APPROVED=0 bash deploy/publish-images.sh; then exit 1; fi
if LEGO_PILOT_APPROVED_REVISION=wrong bash deploy/publish-images.sh; then exit 1; fi
if LEGO_RELEASE_SCOPE=external LEGO_DISTRIBUTION_APPROVED=1 LEGO_DISTRIBUTION_APPROVED_REVISION="$GITHUB_SHA" bash deploy/publish-images.sh; then exit 1; fi
if GITHUB_EVENT_NAME=push bash deploy/publish-images.sh; then exit 1; fi
if GITHUB_REF_NAME=latest bash deploy/publish-images.sh; then exit 1; fi
test ! -s "$FAKE_LOG"
printf '%s\n' '{"status":"REVIEW_REQUIRED","highCriticalTotal":1}' > "$out/security/scan-summary.json"
if bash deploy/publish-images.sh; then exit 1; fi
test ! -s "$FAKE_LOG"
echo 'Private pilot approval, privacy checks, release event, version, no overwrite, registry-error fail-closed and digest manifest: PASS'
