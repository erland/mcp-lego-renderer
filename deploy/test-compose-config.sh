#!/usr/bin/env bash
# Real Docker Compose normalization, synthetic environment, no containers or secrets.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cat > "$work/fixture.env" <<'ENV'
LEGO_VERSION=v0.5.2
LEGO_STORAGE_PATH=/srv/lego-storage/private
LEGO_STORAGE_CAP_BYTES=17179869184
PUBLIC_ORIGIN=https://lego.example.test
GOOGLE_CLIENT_ID=fixture
GOOGLE_CLIENT_SECRET=fixture
GOOGLE_ALLOWED_EMAILS=fixture@example.test
OAUTH_ALLOWED_REDIRECT_URIS=https://client.example.test/callback
OAUTH_SIGNING_KEY=fixture
MODAL_CREDENTIAL_ENCRYPTION_KEY=fixture
DB_HOST=postgres
DB_NAME=lego
DB_USER=fixture
DB_PASSWORD=fixture
ENV
dc(){ docker compose --env-file "$work/fixture.env" -f compose.yaml "$@"; }
# Guard against reintroducing the reported import syntax.
test "$(grep -Fc 'source: "${LEGO_STORAGE_PATH}"' compose.yaml)" = 2
test "$(grep -Fc 'create_host_path: false' compose.yaml)" = 2
if grep -Eq '(^x-|<<:|volumes: *\[)' compose.yaml; then
  echo 'Unexpected aliases or inline volume list' >&2; exit 1
fi
dc --profile dispatch config --format json > "$work/config.json"
dc config --services > "$work/default-services.txt"
python3 - "$work/config.json" "$work/default-services.txt" <<'PY'
import json,sys
from pathlib import Path
s=json.load(open(sys.argv[1]))["services"]
assert set(s)=={"migrate","mcp","job-worker"}
assert set(Path(sys.argv[2]).read_text().split())=={"migrate","mcp"}
prefix="ghcr.io/erland/mcp-lego-renderer-"
assert s["mcp"]["image"]==prefix+"api:v0.5.2"
assert s["migrate"]["image"]==s["job-worker"]["image"]==prefix+"dispatcher:v0.5.2"
assert s["migrate"]["command"]==["dist/migrate-cli.js"]
assert not s["migrate"].get("volumes")
for name,svc in s.items():
    assert svc["user"]=="10001:10001" and svc["platform"]=="linux/amd64"
    assert svc["read_only"] is True and svc["init"] is True
    assert svc["cap_drop"]==["ALL"] and svc["security_opt"]==["no-new-privileges:true"]
    assert svc["pids_limit"]==128 and not svc.get("ports") and not svc.get("privileged",False)
    assert svc["tmpfs"]==["/tmp:rw,nosuid,nodev,size=128m,mode=1777"]
    assert svc["logging"]["driver"]=="local" and svc["logging"]["options"]=={"max-size":"10m","max-file":"3"}
    if name!="migrate":
        assert len(svc["volumes"])==1
        v=svc["volumes"][0]
        assert v["type"]=="bind" and v["source"]=="/srv/lego-storage/private" and v["target"]=="/private"
        assert v.get("bind", {}).get("create_host_path", False) is False
        assert svc["depends_on"]["migrate"]["condition"]=="service_completed_successfully"
        assert svc["environment"]["LEGO_ENABLE_JOB_ADMISSION"]=="0"
        assert svc["environment"]["LEGO_STORAGE_PATH"]==v["source"]
assert s["job-worker"]["depends_on"]["mcp"]["condition"]=="service_healthy"
assert s["job-worker"]["environment"]["LEGO_ENABLE_MODAL_DISPATCH"]=="0"
assert s["job-worker"]["profiles"]==["dispatch"]
assert s["mcp"]["healthcheck"]["test"]==["CMD","node","dist/ops/health.js"]
assert s["mcp"]["expose"]==["3000"]
PY
# Empty source must be rejected (no anonymous or fallback volume).
if LEGO_STORAGE_PATH= dc --profile dispatch config --quiet > "$work/empty-source.log" 2>&1; then
  echo 'Empty bind source unexpectedly accepted' >&2; exit 1
fi
grep -q 'LEGO_STORAGE_PATH' "$work/empty-source.log"
echo 'Compose config, explicit shared bind, migration gate, image version, hardening, disabled dispatch and empty-source rejection: PASS'
