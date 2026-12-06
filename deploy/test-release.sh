#!/usr/bin/env bash
# Fake registry and fake release API, real publication/source gate logic.
set -euo pipefail
cd "$(dirname "$0")/.."
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/project/deploy" "$work/project/worker/output/deployment/distribution" "$work/bin"
cp deploy/publish-images.sh deploy/check-pilot-approval.sh deploy/source-access-baseline.json "$work/project/deploy/"
cp deploy/public-source.py "$work/project/deploy/public-source-real.py"
# Explicitly fake the already-verified image/source build evidence and upstream
# access in this registry fixture. Run the real index/asset verification gate;
# actual build and anonymous access are checked in the production worker CI.
cat > "$work/project/deploy/public-source.py" <<'PY'
import importlib.util,sys
from pathlib import Path
from unittest.mock import patch
spec=importlib.util.spec_from_file_location("public_source",Path(__file__).with_name("public-source-real.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
assert sys.argv[1]=="verify"
with patch.object(m,"current_evidence",return_value=(None,None,None,None,None)), \
     patch.object(m,"compatible",return_value=True),patch.object(m,"verify_access",return_value="b"*64), \
     patch.object(m,"public_head"):
    m.verify_uploaded(Path(sys.argv[2]),Path(sys.argv[3]),sys.argv[4],sys.argv[5])
PY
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
(out/"security").mkdir()
names=("lego-api-dev011","lego-dispatch-dev011","lego-worker-dev004")
(out/"security/scan-summary.json").write_text(json.dumps({"status":"NO_HIGH_CRITICAL_REPORTED","highCriticalTotal":0,"images":{n:{"imageId":img} for n in names}}))
inv=out/"distribution/source-versions.tsv"
inv.write_text("source\tversion\nacl\t2.3.2-1build1.1\nldview\t4.7\n")
baseline_path=pathlib.Path("deploy/source-access-baseline.json")
baseline=json.loads(baseline_path.read_text())
baseline["sourceInventorySha256"]=hashlib.sha256(inv.read_bytes()).hexdigest()
baseline_path.write_text(json.dumps(baseline))
index={"status":"CORRESPONDING_SOURCE_REFERENCED","revision":os.environ["RELEASE_REVISION"],"imageIds":{n:img for n in names},"sourceInventorySha256":baseline["sourceInventorySha256"],"ubuntuSourcePackages":1,"ldviewRevision":"1e390e405e0dd9cc252c4e448ccfdd4fc22291ea","ldviewBinarySha256":"f5527d42fdf56e64a66853c6f36c50139241728bb2c3255f880d8e8b9660d7ad","nodeVersion":"v22.23.1","nodeBinarySha256":baseline["nodeBinarySha256"],"ldrawSha256":"5aa29ab0e89f8956922eb3ccee8bdc98b99c1b51f2766ca3419315b9ad210241","accessMode":baseline["accessMode"],"sourceAccessReviewSha256":"b"*64,"sourceAccessSha256":hashlib.sha256(baseline_path.read_bytes()).hexdigest(),"assets":[{"name":n,"size":10,"sha256":h} for n in ("THIRD-PARTY-SOURCES.md","third-party-notices.tar.gz")]}
(out/"public-source-index.json").write_text(json.dumps(index))
PY
cat > "$work/bin/gh" <<'SH'
#!/usr/bin/env python3
import hashlib,json,os,pathlib
import sys
repo="repos/"+os.environ["GITHUB_REPOSITORY"]
assert sys.argv[1]=="api"
if sys.argv[2]==repo:
    print(json.dumps({"private":os.environ["FAKE_MODE"]=="private-source","visibility":"private" if os.environ["FAKE_MODE"]=="private-source" else "public"}))
    sys.exit(0)
assert sys.argv[2]==repo+"/releases/tags/"+os.environ["RELEASE_TAG"], "Old release API must never be called"
p=pathlib.Path("worker/output/deployment/public-source-index.json")
a=json.loads(p.read_text())["assets"]+[{"name":p.name,"size":p.stat().st_size,"sha256":hashlib.sha256(p.read_bytes()).hexdigest()}]
if os.environ["FAKE_MODE"]=="missing-source": a=a[1:]
if os.environ["FAKE_MODE"]=="corrupt-source": a[0]["sha256"]="0"*64
print(json.dumps({"tag_name":os.environ["RELEASE_TAG"],"draft":False,"published_at":"2026-12-03T00:00:00Z","assets":[{"name":i["name"],"state":"uploaded","size":i["size"],"digest":"sha256:"+i["sha256"]} for i in a]}))
SH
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
chmod 700 "$work/bin/docker" "$work/bin/gh"
bash deploy/publish-images.sh --preflight
test "$(grep -c '^push ' "$FAKE_LOG" || true)" = 0
bash deploy/publish-images.sh
python3 - "$out/release-manifest.json" <<'PY'
import json,sys
m=json.load(open(sys.argv[1]))
assert set(m["images"])=={"api","dispatcher","renderer"}
assert m["releaseScope"]=="public-images" and "anonymousPullDenied" not in m
assert len(m["publicSourceIndexSha256"])==64
assert all("@sha256:" in x["digest"] for x in m["images"].values())
assert all(x["tag"].endswith(":"+m["version"]) for x in m["images"].values())
PY
test "$(grep -c '^push ' "$FAKE_LOG")" = 3
for mode in existing denied mismatch missing-source corrupt-source private-source; do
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
printf '%s\n' '{"status":"REVIEW_REQUIRED","highCriticalTotal":1}' > "$out/security/scan-summary.json"
if bash deploy/publish-images.sh; then exit 1; fi
test ! -s "$FAKE_LOG"
echo 'Owner release/retry, source assets before images, no overwrite, remote digest/image verification and security gate: PASS'
