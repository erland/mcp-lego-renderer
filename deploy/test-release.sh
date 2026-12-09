#!/usr/bin/env bash
# Fake registry, real publication and tested-image identity logic.
set -euo pipefail
cd "$(dirname "$0")/.."
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/project/deploy" "$work/project/worker/output/deployment" "$work/bin"
cp deploy/publish-images.sh deploy/check-pilot-approval.sh "$work/project/deploy/"
cd "$work/project"
git init -q
git -c user.name=CI -c user.email=ci@example.test commit --allow-empty -qm fixture
export GITHUB_SHA="$(git rev-parse HEAD)" GITHUB_REPOSITORY=erland/mcp-lego-renderer GITHUB_EVENT_NAME=release
export RELEASE_TAG=v9.8.7 RELEASE_REVISION="$GITHUB_SHA" GITHUB_REF=refs/tags/v9.8.7 GITHUB_ACTOR=erland GITHUB_TRIGGERING_ACTOR=erland
export FAKE_LOG="$work/registry.log" FAKE_MODE=normal
export PATH="$work/bin:$PATH"
out=worker/output/deployment
printf '%s\n' '{"status":"PASS"}' > "$out/compose-report.json"
python3 - "$out" <<'PY'
import hashlib,json,pathlib,sys,os
out=pathlib.Path(sys.argv[1]); h="a"*64; img="sha256:"+str(1).zfill(64)
(out/"renderer-provenance.json").write_text(json.dumps({"renderer_source_sha256":h,"ldraw_sha256":h}))
names=("lego-api:dev011","lego-dispatch:dev011","lego-worker:dev004")
(out/"tested-images.tsv").write_text("".join(f"{n}\t{img}\n" for n in names))
PY
cat > "$work/bin/docker" <<'SH'
#!/usr/bin/env bash
set -eu
printf '%s\n' "$*" >> "$FAKE_LOG"
if [ "$1 $2" = "image inspect" ]; then
  if [ "$FAKE_MODE" = mismatch ]; then printf "sha256:%064d\n" 9; else printf "sha256:%064d\n" 1; fi
  exit 0
fi
if [ "$1 $2" = "manifest inspect" ]; then
  if [ "$3" = --verbose ]; then
    if [ "$FAKE_MODE" = remote-mismatch ]; then n=9; else n=1; fi
    printf '{"Descriptor":{"digest":"sha256:%064d"},"SchemaV2Manifest":{"config":{"digest":"sha256:%064d"}}}\n' "$n" 1
    exit 0
  fi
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
bash deploy/publish-images.sh --preflight
test "$(grep -c '^push ' "$FAKE_LOG" || true)" = 0
bash deploy/publish-images.sh
python3 - "$out/release-manifest.json" <<'PY'
import json,sys
m=json.load(open(sys.argv[1]))
assert set(m["images"])=={"api","dispatcher","renderer"}
assert m["releaseScope"]=="public-images" and "anonymousPullDenied" not in m
assert "publicSourceIndexSha256" not in m
assert "securityReportSha256" not in m
assert all("@sha256:" in x["digest"] for x in m["images"].values())
assert all(x["tag"].endswith(":"+m["version"]) for x in m["images"].values())
PY
test "$(grep -c '^push ' "$FAKE_LOG")" = 3
for mode in existing denied mismatch; do
  : > "$FAKE_LOG"
  if FAKE_MODE="$mode" bash deploy/publish-images.sh; then exit 1; fi
  if grep -q '^push ' "$FAKE_LOG"; then echo "Unexpected registry push in $mode" >&2; exit 1; fi
done
: > "$FAKE_LOG"
rm -f "$out/release-manifest.json"
if FAKE_MODE=remote-mismatch bash deploy/publish-images.sh; then exit 1; fi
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
GITHUB_EVENT_NAME=workflow_dispatch GITHUB_REF=refs/heads/main GITHUB_SHA=1111111111111111111111111111111111111111 RELEASE_PROJECT_ROOT="$PWD" bash deploy/publish-images.sh
test "$(grep -c '^push ' "$FAKE_LOG")" = 3
: > "$FAKE_LOG"
# A missing test receipt still blocks publication, but no scanner report is required.
mv "$out/tested-images.tsv" "$out/tested-images.saved"
if bash deploy/publish-images.sh; then exit 1; fi
test ! -s "$FAKE_LOG"
mv "$out/tested-images.saved" "$out/tested-images.tsv"
test ! -e "$out/security"
echo 'Owner release/retry, no overwrite, tested image and remote digest verification: PASS'
