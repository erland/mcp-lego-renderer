#!/usr/bin/env bash
# Shared host-side service verification; no image build or external credentials.
set -euo pipefail
cd "$(dirname "$0")/../service"
mkdir -p output
printf '%s\n' "$(git rev-parse HEAD)" > output/revision.txt
node --version | tee output/node-version.txt
npm --version | tee output/npm-version.txt
test -s package-lock.json
echo "COMMITTED_LOCK" > output/lock-status.txt
cp package-lock.json output/package-lock.json
sha256sum package-lock.json > output/lock-sha256.txt
npm ci --ignore-scripts --no-audit --no-fund
npm ls --depth=0 > output/dependencies.txt
node tests/provision-ci.mjs
npm run build 2>&1 | tee output/build.log
python3 -m unittest discover -s tests -p test_modal_controller.py -v
npm test 2>&1 | tee output/test.log
MIGRATION_DATABASE_URL="$TEST_MIGRATION_DATABASE_URL" npm run db:migrate 2>&1 | tee output/migrate.log
browser_dir="$RUNNER_TEMP/lego-browser"
mkdir -p "$browser_dir"
# Test-only tooling outside the service dependency lock and image.
npm install --prefix "$browser_dir" --no-save --package-lock=false --ignore-scripts --no-audit --no-fund playwright@1.56.1
node "$browser_dir/node_modules/playwright/cli.js" install --with-deps webkit
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=127.0.0.1' -addext 'subjectAltName=IP:127.0.0.1' -keyout "$browser_dir/key.pem" -out "$browser_dir/cert.pem" 2>/dev/null
LEGO_BROWSER_REQUIRE="$browser_dir/package.json" LEGO_BROWSER_CERT="$browser_dir/cert.pem" LEGO_BROWSER_KEY="$browser_dir/key.pem" node --test --test-reporter=spec tests/browser-forms.mjs 2>&1 | tee output/browser-forms.log
sha256sum -c output/lock-sha256.txt
