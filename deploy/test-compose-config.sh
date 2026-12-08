#!/usr/bin/env bash
# Real Docker Compose normalization, synthetic environment, no containers or secrets.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cat > "$work/fixture.env" <<'ENV'
LEGO_VERSION=v0.5.2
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
test "$(grep -Fc -- '- artifacts:/private' compose.yaml)" = 2
if grep -Eq '(^x-|<<:|volumes: *\[)' compose.yaml; then
  echo 'Unexpected aliases or inline volume list' >&2; exit 1
fi
dc --profile dispatch config --format json > "$work/config.json"
dc config --services > "$work/default-services.txt"
python3 - "$work/config.json" "$work/default-services.txt" <<'PY'
import json,sys
from pathlib import Path
cfg=json.load(open(sys.argv[1])); s=cfg["services"]
assert set(cfg["volumes"])=={"artifacts"}
assert not cfg["volumes"]["artifacts"].get("external",False)
assert set(s)=={"migrate","mcp","job-worker"}
assert set(Path(sys.argv[2]).read_text().split())=={"migrate","mcp"}
prefix="ghcr.io/erland/mcp-lego-renderer-"
assert s["mcp"]["image"]==prefix+"api:v0.5.2"
assert s["migrate"]["image"]==s["job-worker"]["image"]==prefix+"dispatcher:v0.5.2"
assert s["migrate"]["command"]==["dist/migrate-cli.js"]
assert s["mcp"]["environment"]["LEGO_MAX_DAILY_JOBS"]=="10"
assert all("LEGO_MAX_DAILY_JOBS" not in s[n]["environment"] for n in ("migrate","job-worker"))
assert s["mcp"]["environment"]["LEGO_MODAL_APP"]==s["job-worker"]["environment"]["LEGO_MODAL_APP"]
assert not s["migrate"].get("volumes")
assert s["migrate"]["environment"]["LEGO_ALLOW_LEGACY_RESET"]=="0"
assert s["migrate"]["environment"]["LEGO_ENABLE_JOB_ADMISSION"]=="0"
assert s["migrate"]["environment"]["LEGO_ENABLE_MODAL_DISPATCH"]=="0"
assert all("LEGO_ALLOW_LEGACY_RESET" not in s[n]["environment"] for n in ("mcp","job-worker"))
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
        assert v["type"]=="volume" and v["source"]=="artifacts" and v["target"]=="/private"
        assert svc["depends_on"]["migrate"]["condition"]=="service_completed_successfully"
        assert svc["environment"]["LEGO_ENABLE_JOB_ADMISSION"]=="0"
        assert svc["environment"]["LEGO_STORAGE_MAX_BYTES"]=="2147483648"
        assert svc["environment"]["LEGO_STORAGE_MIN_FREE_BYTES"]=="268435456"
        assert "LEGO_STORAGE_PATH" not in svc["environment"]
assert s["job-worker"]["depends_on"]["mcp"]["condition"]=="service_healthy"
assert s["job-worker"]["environment"]["LEGO_ENABLE_MODAL_DISPATCH"]=="0"
assert s["job-worker"]["profiles"]==["dispatch"]
assert s["migrate"]["restart"]=="no"
assert s["mcp"]["restart"]==s["job-worker"]["restart"]=="unless-stopped"
assert s["mcp"]["healthcheck"]["test"]==["CMD","node","dist/ops/health.js"]
assert s["mcp"]["expose"]==["3000"]
PY
for value in 1 50 1000 ""; do
  LEGO_MAX_DAILY_JOBS="$value" dc --profile dispatch config --format json |
    python3 -c 'import json,sys; s=json.load(sys.stdin)["services"]; assert s["mcp"]["environment"]["LEGO_MAX_DAILY_JOBS"]==(sys.argv[1] or "10")' "$value"
done
LEGO_ALLOW_LEGACY_RESET=1 LEGO_ENABLE_JOB_ADMISSION=1 LEGO_ENABLE_MODAL_DISPATCH=1 dc --profile dispatch config --format json |
  python3 -c 'import json,sys; e=json.load(sys.stdin)["services"]["migrate"]["environment"]; assert all(e[k]=="1" for k in ("LEGO_ALLOW_LEGACY_RESET","LEGO_ENABLE_JOB_ADMISSION","LEGO_ENABLE_MODAL_DISPATCH"))'
echo 'Compose config, named shared volume, storage defaults, migration gate, image version, hardening, reset opt-in and disabled dispatch: PASS'
