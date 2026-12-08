#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
root="$PWD"
out="$root/worker/output/deployment"
mkdir -p "$out"
work="$(mktemp -d)"
project="lego-ci-$RANDOM-$$"
restore_volume="$project-restored"
legacy_reset_volume="$project-reset"
legacy_rollback_volume="$project-reset-rollback"
mkdir "$work/legacy"
dc(){ docker compose --project-name "$project" --env-file "$work/config.env" -f "$root/compose.yaml" -f "$root/deploy/compose.ci.yaml" "$@"; }
cleanup(){
  status=$?
  if [ -f "$work/config.env" ]; then
    dc ps -a > "$out/compose-final-status.txt" 2>&1 || true
    dc logs --no-color postgres > "$out/compose-postgres.log" 2>&1 || true
    dc logs --no-color migrate mcp > "$out/compose-service.log" 2>&1 || true
    dc --profile dispatch down --volumes --remove-orphans --timeout 15 >/dev/null 2>&1 || true
  fi
  docker volume rm "$restore_volume" "$legacy_reset_volume" "$legacy_rollback_volume" >/dev/null 2>&1 || true
  # The legacy fixture is owned by container UID 10001, not the runner.
  sudo rm -rf -- "$work/legacy"
  rm -rf -- "$work"
  exit "$status"
}
trap cleanup EXIT
signing="$(openssl genpkey -algorithm ED25519 -outform DER | base64 -w0)"
key="$(openssl rand -base64 32)"
cat > "$work/config.env" <<EOF
LEGO_API_IMAGE=lego-api:dev011
LEGO_DISPATCH_IMAGE=lego-dispatch:dev011
LEGO_STORAGE_MAX_BYTES=536870912
LEGO_STORAGE_MIN_FREE_BYTES=67108864
PUBLIC_ORIGIN=https://lego.example.test
GOOGLE_CLIENT_ID=ci-fixture
GOOGLE_CLIENT_SECRET=ci-fixture
GOOGLE_ALLOWED_EMAILS=test@example.test
OAUTH_ALLOWED_REDIRECT_URIS=https://client.example.test/callback
OAUTH_SIGNING_KEY=$signing
MODAL_CREDENTIAL_ENCRYPTION_KEY=$key
MIGRATION_DATABASE_URL=postgres://lego_migrate:ci-migrate-only@postgres:5432/lego_test
DATABASE_URL=postgres://lego_runtime:ci-runtime-only@postgres:5432/lego_test
DISPATCH_DATABASE_URL=postgres://lego_dispatch_runtime:ci-dispatch-only@postgres:5432/lego_test
LEGO_ENABLE_JOB_ADMISSION=0
LEGO_ENABLE_MODAL_DISPATCH=0
LEGO_TLS_PROXY_READY=1
EOF
unset signing key
docker compose version | tee "$out/compose-version.txt"
dc --profile dispatch config --quiet
# Docker Compose automatically creates the named volume, populated from the image's 0700 directory.
volume="$(dc --profile dispatch config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["volumes"]["artifacts"]["name"])')"
test -n "$volume"
# Verify actual Compose version interpolation with the same main contract.
LEGO_VERSION=v0.5.2 LEGO_API_IMAGE= LEGO_DISPATCH_IMAGE= dc --profile dispatch config --format json |
  python3 -c 'import json,sys; s=json.load(sys.stdin)["services"]; p="ghcr.io/erland/mcp-lego-renderer-"; assert s["mcp"]["image"]==p+"api:v0.5.2"; assert s["migrate"]["image"]==s["job-worker"]["image"]==p+"dispatcher:v0.5.2"; assert s["mcp"]["environment"]["LEGO_VERSION"]==s["job-worker"]["environment"]["LEGO_VERSION"]=="v0.5.2"'
# Also run the real local Compose tests without downloading unbuilt public tags.
dc up -d postgres
# The official image briefly starts a socket-only server during initdb.
# Wait for the final TCP listener, not that temporary initialization server.
ready=0
for i in $(seq 1 60); do
  if dc exec -T -e PGPASSWORD=ci-only-postgres-fixture postgres psql -h 127.0.0.1 -U postgres -d lego_test -v ON_ERROR_STOP=1 -tAc 'SELECT 1' >/dev/null 2>&1; then ready=1; break; fi
  sleep 1
done
if [ "$ready" != 1 ]; then echo 'PostgreSQL TCP readiness timed out' >&2; exit 1; fi
printf '%s\n' 'Final PostgreSQL TCP listener ready' > "$out/postgres-readiness.txt"
dc exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -d lego_test < deploy/provision.sql
dc exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -d lego_test <<'SQL'
ALTER ROLE lego_migrate PASSWORD 'ci-migrate-only';
ALTER ROLE lego_runtime PASSWORD 'ci-runtime-only';
ALTER ROLE lego_dispatch_runtime PASSWORD 'ci-dispatch-only';
SQL
# Negative gate: invalid migration credential must not start API.
if MIGRATION_DATABASE_URL=postgres://lego_migrate:invalid@postgres:5432/lego_test dc up -d mcp > "$out/migration-negative.log" 2>&1; then
  echo 'Migration gate unexpectedly passed' >&2; exit 1
fi
id="$(dc ps -a -q mcp)"
if [ -n "$id" ]; then test "$(docker inspect "$id" --format '{{.State.Running}}')" = false; fi
dc rm -f migrate mcp
dc up -d --wait --wait-timeout 90 mcp
test "$(docker inspect "$(dc ps -a -q migrate)" --format '{{.State.ExitCode}}')" = 0
test "$(docker inspect "$(dc ps -q mcp)" --format '{{.State.Health.Status}}')" = healthy
test "$(docker inspect "$(dc ps -q mcp)" --format '{{.HostConfig.ReadonlyRootfs}}')" = true
bindings="$(docker inspect "$(dc ps -q mcp)" --format '{{json .HostConfig.PortBindings}}')"
[[ "$bindings" = '{}' || "$bindings" = null ]]
# Profile is disabled: no renderer/dispatcher can start automatically.
test -z "$(dc --profile dispatch ps -q job-worker)"
dc exec -T mcp node dist/ops/health.js
# Real API process regression: terminate idle connections, not the database or
# container. The same process must recover without relying on restart policy.
api_id="$(dc ps -q mcp)"
api_restarts="$(docker inspect "$api_id" --format '{{.RestartCount}}')"
api_started="$(docker inspect "$api_id" --format '{{.State.StartedAt}}')"
dc exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -d lego_test -Atc "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename='lego_runtime' AND datname='lego_test' AND state='idle'" > "$out/api-db-termination.txt"
grep -qx t "$out/api-db-termination.txt"
recovered=0
for i in $(seq 1 30); do
  if dc logs --no-color mcp | grep -F '"event":"lego_db_pool_error","service":"api","code":"57P01"' >/dev/null && dc exec -T mcp node dist/ops/health.js; then recovered=1; break; fi
  sleep 1
done
test "$recovered" = 1
test "$(docker inspect "$api_id" --format '{{.RestartCount}}')" = "$api_restarts"
test "$(docker inspect "$api_id" --format '{{.State.StartedAt}}')" = "$api_started"
test "$(docker inspect "$(dc ps -q mcp)" --format '{{range .Mounts}}{{if eq .Destination "/private"}}{{.Type}}:{{.Name}}{{end}}{{end}}')" = "volume:$volume"
test "$(dc exec -T mcp stat -c '%u:%g %a' /private)" = "10001:10001 700"
dc exec -T mcp node --input-type=module < deploy/seed-smoke.mjs | tee "$out/compose-seed.log"
if dc run --rm --no-deps job-worker > "$out/disabled-dispatch.log" 2>&1; then
  echo 'Disabled dispatcher unexpectedly started' >&2; exit 1
fi
grep -q '"event":"lego_dispatcher_stopped","outcome":"failure","stage":"configuration"' "$out/disabled-dispatch.log"
# The production dispatcher image can verify both restricted roles and the shared bytes,
# without entering dispatch-main or importing any external credentials.
dc run --rm --no-deps -T job-worker --input-type=module < deploy/check-volume-smoke.mjs | tee "$out/compose-volume.log"
# Restart API and verify the actual storage survives container replacement.
dc stop mcp
dc rm -f mcp
dc up -d --wait --wait-timeout 90 mcp
dc exec -T mcp node dist/ops/health.js
dc run --rm --no-deps -T job-worker --input-type=module < deploy/check-volume-smoke.mjs
# Same hardened database, alternate split configuration. Verify credentials are
# assigned only to the appropriate service, without printing Compose secrets.
cp "$work/config.env" "$work/url-config.env"
sed -i '/^DATABASE_URL=/d; /^MIGRATION_DATABASE_URL=/d; /^DISPATCH_DATABASE_URL=/d' "$work/config.env"
cat >> "$work/config.env" <<'ENV'
DB_HOST=postgres
DB_NAME=lego_test
DB_USER=lego_runtime
DB_PASSWORD=ci-runtime-only
DB_MIGRATION_USER=lego_migrate
DB_MIGRATION_PASSWORD=ci-migrate-only
DB_DISPATCH_USER=lego_dispatch_runtime
DB_DISPATCH_PASSWORD=ci-dispatch-only
ENV
dc --profile dispatch config --format json | python3 -c 'import json,sys; s=json.load(sys.stdin)["services"]; a=s["mcp"]["environment"]; w=s["job-worker"]["environment"]; m=s["migrate"]["environment"]; assert a["DB_USER"]=="lego_runtime" and a["DB_PASSWORD"]=="ci-runtime-only"; assert w["DB_USER"]=="lego_dispatch_runtime" and w["DB_PASSWORD"]=="ci-dispatch-only"; assert m["DB_MIGRATION_PASSWORD"]=="ci-migrate-only"; assert not any(k.startswith(("DB_MIGRATION_","DB_DISPATCH_")) for k in a); assert not any(k.startswith(("DB_MIGRATION_","DB_DISPATCH_")) for k in w)'
dc rm -sf mcp migrate
dc up -d --wait --wait-timeout 90 mcp
dc exec -T mcp node dist/ops/health.js
dc run --rm --no-deps -T job-worker --input-type=module < deploy/check-volume-smoke.mjs | tee "$out/split-three-login-volume.log"
dc stop mcp
cp "$work/url-config.env" "$work/config.env"
# Simulate a consistent offline backup/restore with disposable fixture rows, not provider jobs.
dc stop mcp
dc exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -d lego_test <<'SQL'
UPDATE lego.jobs SET status='running',phase='rendering',claim_id='44444444-4444-4444-8444-444444444444',heartbeat_at=now() WHERE owner_id='33333333-3333-4333-8333-333333333333';
SQL
dc exec -T postgres pg_dump -U postgres -Fc lego_test > "$work/db.dump"
docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --entrypoint tar --mount "type=volume,source=$volume,target=/private,readonly" lego-api:dev011 --numeric-owner -C /private -cf - . > "$work/files.tar"
sudo chown 10001:10001 "$work/legacy"
sudo chmod 700 "$work/legacy"
sudo tar --numeric-owner --same-owner -xpf "$work/files.tar" -C "$work/legacy"
dc exec -T postgres psql -U postgres -d lego_test -v ON_ERROR_STOP=1 -Atc "SELECT coalesce(json_agg(r),'[]'::json) FROM (SELECT owner_id AS owner, source_sha256 AS digest, source_bytes AS bytes FROM lego.model_versions WHERE source_stored AND deleted_at IS NULL UNION SELECT owner_id,sha256,bytes FROM lego.artifacts WHERE stored) r" > "$work/references.json"
docker volume create "$restore_volume" >/dev/null
# Test actual offline read-only legacy bind -> fresh named volume, with DB reference export.
docker run --rm -i --network none --read-only --cap-drop ALL --security-opt no-new-privileges --mount "type=bind,source=$work/legacy,target=/legacy,readonly" --mount "type=volume,source=$restore_volume,target=/private" lego-api:dev011 dist/ops/migrate-storage.js confirmed_offline < "$work/references.json" | tee "$out/storage-migration.log"
# Retrying must not overwrite data; source remains readable and identical.
docker run --rm -i --network none --read-only --cap-drop ALL --security-opt no-new-privileges --mount "type=bind,source=$work/legacy,target=/legacy,readonly" --mount "type=volume,source=$restore_volume,target=/private" lego-api:dev011 dist/ops/migrate-storage.js confirmed_offline < "$work/references.json" | tee "$out/storage-migration-retry.log"
sudo tar --numeric-owner -C "$work/legacy" -df "$work/files.tar"
dc exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -d postgres <<'SQL'
CREATE DATABASE lego_restored;
REVOKE ALL ON DATABASE lego_restored FROM PUBLIC;
GRANT CONNECT ON DATABASE lego_restored TO lego_migrate,lego_runtime,lego_dispatch_runtime;
GRANT CREATE ON DATABASE lego_restored TO lego_migrate;
SQL
dc exec -T postgres pg_restore -U postgres -d lego_restored --exit-on-error < "$work/db.dump"
restored_dispatch=postgres://lego_dispatch_runtime:ci-dispatch-only@postgres:5432/lego_restored
dc run --rm --no-deps -e DATABASE_URL=postgres://lego_runtime:ci-runtime-only@postgres:5432/lego_restored -e DISPATCH_DATABASE_URL="$restored_dispatch" -e MIGRATION_DATABASE_URL=postgres://lego_migrate:ci-migrate-only@postgres:5432/lego_restored migrate
dc run --rm --no-deps -T -v "$restore_volume:/private" -e DISPATCH_DATABASE_URL="$restored_dispatch" job-worker --input-type=module < deploy/check-volume-smoke.mjs | tee "$out/restore-volume.log"
dc run --rm --no-deps -e DISPATCH_DATABASE_URL="$restored_dispatch" job-worker dist/ops/recovery.js restore-fence confirmed_all_compute_stopped | tee "$out/restore-fence.log"
sql(){ dc exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -d lego_restored -tAc "$1"; }
test "$(sql "SELECT count(*) FROM lego.jobs WHERE status IN ('queued','running')")" = 0
test "$(sql "SELECT count(*) FROM lego.jobs WHERE status='needs_recovery'")" = 1
jid="$(sql "SELECT id FROM lego.jobs WHERE status='needs_recovery'")"
if dc run --rm --no-deps -e DISPATCH_DATABASE_URL="$restored_dispatch" job-worker dist/ops/recovery.js acknowledge 33333333-3333-4333-8333-333333333333 "$jid" 55555555-5555-4555-8555-555555555555 confirmed_stopped; then exit 1; fi
dc run --rm --no-deps -e DISPATCH_DATABASE_URL="$restored_dispatch" job-worker dist/ops/recovery.js acknowledge 33333333-3333-4333-8333-333333333333 "$jid" 44444444-4444-4444-8444-444444444444 confirmed_stopped | tee "$out/restore-ack.log"
test "$(sql "SELECT count(*) FROM lego.jobs WHERE status='cancelled'")" = 3
# CHANGE-001B2: actual old-prefix database and private volume, explicit reset
# and migration, plus rollback of a consistent offline snapshot. All names,
# passwords and data are disposable fixture-only. No provider credentials.
dc exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -d postgres <<'SQL'
CREATE DATABASE lego_legacy_reset;
CREATE DATABASE lego_legacy_rollback;
REVOKE ALL ON DATABASE lego_legacy_reset,lego_legacy_rollback FROM PUBLIC;
GRANT CONNECT ON DATABASE lego_legacy_reset,lego_legacy_rollback TO lego_migrate,lego_runtime,lego_dispatch_runtime;
GRANT CREATE ON DATABASE lego_legacy_reset,lego_legacy_rollback TO lego_migrate;
SQL
docker volume create "$legacy_reset_volume" >/dev/null
docker volume create "$legacy_rollback_volume" >/dev/null
legacy_run(){
  local db="$1"; shift
  dc run --rm --no-deps -T -e DATABASE_URL="postgres://lego_runtime:ci-runtime-only@postgres:5432/$db" -e DISPATCH_DATABASE_URL="postgres://lego_dispatch_runtime:ci-dispatch-only@postgres:5432/$db" -e MIGRATION_DATABASE_URL="postgres://lego_migrate:ci-migrate-only@postgres:5432/$db" -e LEGO_ENABLE_JOB_ADMISSION=0 -e LEGO_ENABLE_MODAL_DISPATCH=0 "$@"
}
legacy_run lego_legacy_reset -v "$legacy_reset_volume:/private" -e LEGO_RESET_FIXTURE_MODE=seed migrate --input-type=module < deploy/legacy-reset-fixture.mjs | tee "$out/legacy-reset-seed.log"
dc exec -T postgres pg_dump -U postgres -Fc lego_legacy_reset > "$work/legacy-reset.dump"
docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --entrypoint tar --mount "type=volume,source=$legacy_reset_volume,target=/private,readonly" lego-api:dev011 --numeric-owner -C /private -cf - . > "$work/legacy-reset.tar"
# Verify the backup before acknowledging it in the explicit reset command.
dc exec -T postgres pg_restore -U postgres -d lego_legacy_rollback --exit-on-error < "$work/legacy-reset.dump"
docker run --rm -i --network none --read-only --cap-drop ALL --security-opt no-new-privileges --entrypoint tar --mount "type=volume,source=$legacy_rollback_volume,target=/private" lego-api:dev011 -C /private -xpf - < "$work/legacy-reset.tar"
legacy_run lego_legacy_rollback -v "$legacy_rollback_volume:/private" -e LEGO_RESET_FIXTURE_MODE=restored migrate --input-type=module < deploy/legacy-reset-fixture.mjs | tee "$out/legacy-rollback-proof.log"
if legacy_run lego_legacy_reset migrate > "$out/legacy-migration-refused.log" 2>&1; then echo 'Nonempty legacy migration unexpectedly succeeded' >&2; exit 1; fi
grep -q 'legacy model domain is not empty' "$out/legacy-migration-refused.log"
if legacy_run lego_legacy_reset migrate dist/ops/reset-legacy-domain.js lego_legacy_reset wrong-confirmation; then exit 1; fi
# H: same deployed migrate service/command, explicit opt-in via Compose interpolation.
if LEGO_ALLOW_LEGACY_RESET=1 legacy_run lego_legacy_reset -e LEGO_ENABLE_JOB_ADMISSION=1 migrate > "$out/legacy-enabled-refused.log" 2>&1; then exit 1; fi
grep -q 'legacy reset requires' "$out/legacy-enabled-refused.log"
LEGO_ALLOW_LEGACY_RESET=1 legacy_run lego_legacy_reset migrate | tee "$out/legacy-reset.log"
python3 - "$out/legacy-reset.log" <<'PY'
import json,sys
r=json.load(open(sys.argv[1])); assert r["status"]=="ok" and len(r["files"])==9
assert r["legacyReset"]=={"models":1,"jobs":1,"artifacts":1}
PY
legacy_run lego_legacy_reset -v "$legacy_reset_volume:/private" -e LEGO_RESET_FIXTURE_MODE=after-reset migrate --input-type=module < deploy/legacy-reset-fixture.mjs | tee "$out/legacy-after-reset.log"
# Repeat with flag still set: the newly uploaded v2 fixture must survive.
LEGO_ALLOW_LEGACY_RESET=1 legacy_run lego_legacy_reset migrate | tee "$out/legacy-reset-repeat.log"
python3 - "$out/legacy-reset-repeat.log" <<'PY'
import json,sys
r=json.load(open(sys.argv[1])); assert r["status"]=="ok" and "legacyReset" not in r
PY
legacy_run lego_legacy_reset -v "$legacy_reset_volume:/private" -e LEGO_RESET_FIXTURE_MODE=after-repeat migrate --input-type=module < deploy/legacy-reset-fixture.mjs | tee "$out/legacy-after-repeat.log"
# The independently restored v1 backup must still be readable after the v2 reset.
legacy_run lego_legacy_rollback -v "$legacy_rollback_volume:/private" -e LEGO_RESET_FIXTURE_MODE=restored migrate --input-type=module < deploy/legacy-reset-fixture.mjs | tee "$out/legacy-rollback-after-reset.log"
# Fresh single-login split configuration, literal Compose dotenv password; no provisioning by the app.
dc rm -sf mcp migrate
dc exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -d postgres <<'SQL'
CREATE ROLE pilot_only LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD 'ci-$literal@:/?#%2F space';
CREATE DATABASE lego_pilot OWNER pilot_only;
REVOKE ALL ON DATABASE lego_pilot FROM PUBLIC;
SQL
# All prior fixture services are stopped; only this disposable CI volume is reset.
docker volume rm "$volume"
sed -i '/^DATABASE_URL=/d; /^MIGRATION_DATABASE_URL=/d; /^DISPATCH_DATABASE_URL=/d' "$work/config.env"
cat >> "$work/config.env" <<'ENV'
DB_HOST=postgres
DB_NAME=lego_pilot
DB_USER=pilot_only
DB_PASSWORD='ci-$literal@:/?#%2F space'
ENV
# A mixed configuration must stop at the migration gate, not silently choose a mode.
if DATABASE_URL=postgres://pilot_only:invalid@postgres:5432/lego_pilot dc up -d mcp > "$out/mixed-db-negative.log" 2>&1; then
  echo 'Mixed database config unexpectedly passed' >&2; exit 1
fi
id="$(dc ps -a -q mcp)"
if [ -n "$id" ]; then test "$(docker inspect "$id" --format '{{.State.Running}}')" = false; fi
dc rm -f migrate mcp
dc up -d --wait --wait-timeout 90 mcp
test "$(docker inspect "$(dc ps -a -q migrate)" --format '{{.State.ExitCode}}')" = 0
dc exec -T mcp node --input-type=module < deploy/seed-smoke.mjs | tee "$out/single-login-seed.log"
dc run --rm --no-deps -T job-worker --input-type=module < deploy/check-volume-smoke.mjs | tee "$out/single-login-volume.log"
dc rm -sf mcp migrate
dc up -d --wait --wait-timeout 90 mcp
dc exec -T mcp node dist/ops/health.js
dc run --rm --no-deps -T job-worker --input-type=module < deploy/check-volume-smoke.mjs
printf '%s\n' '{"status":"PASS","migrationGate":true,"singleLoginInstallRestart":true,"threeLoginInstallRestart":true,"splitThreeLogin":true,"splitLiteralPassword":true,"mixedConfigurationRejected":true,"nonSuperuserMigration":true,"readiness":true,"apiDbTerminationRecovery":true,"disabledDispatcher":true,"privateSharedStorage":true,"namedVolume":true,"storageMigration":true,"restartPersistence":true,"databaseAndFileRestore":true,"legacyResetAndRollback":true,"automaticLegacyReset":true,"legacyResetRepeatPreservesV2":true,"restoreFenceNoReplay":true,"wrongClaimRejected":true,"liveModal":false}' > "$out/compose-report.json"
