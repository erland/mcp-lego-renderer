#!/usr/bin/env bash
# Release rebuild of the same locked renderer used by DEV-004 CI.
set -euo pipefail
cd "$(dirname "$0")/.."
base=ubuntu@sha256:562111b88caa79c71391c0c4d3c2114a7d5c35915c20561fd893cb1e07929e6b
snapshot=20261130T000000Z
ldview=f5527d42fdf56e64a66853c6f36c50139241728bb2c3255f880d8e8b9660d7ad
ldraw=5aa29ab0e89f8956922eb3ccee8bdc98b99c1b51f2766ca3419315b9ad210241
# Fail closed on drift between release locks and the regression workflow/Dockerfiles.
for item in "$base" "$snapshot" "$ldview" "$ldraw"; do
  grep -Fq "$item" .github/workflows/dev004-worker.yml
  grep -Fq "$item" worker/Dockerfile
done
mkdir -p poc/inputs worker/output
asset=ldview-qt5_4.7-ubuntu-24.04.amd64.deb
curl -fsSL --retry 3 "https://github.com/tcobbs/ldview/releases/download/v4.7/$asset" -o "poc/inputs/$asset"
echo "$ldview  poc/inputs/$asset" | sha256sum -c -
curl -fsSL --retry 3 https://library.ldraw.org/library/updates/complete.zip -o poc/inputs/complete.zip
echo "$ldraw  poc/inputs/complete.zip" | sha256sum -c -
cp /etc/ssl/certs/ca-certificates.crt poc/inputs/ca-certificates.crt
deps="$(dpkg-deb -f "poc/inputs/$asset" Depends)"
pre="$(dpkg-deb -f "poc/inputs/$asset" Pre-Depends)"
if [[ -n "$pre" ]]; then deps="$deps, $pre"; fi
test -n "$deps"
docker build --platform linux/amd64 -f worker/deps.Dockerfile --build-arg BASE_IMAGE="$base" --build-arg APT_SNAPSHOT="$snapshot" --build-arg LDVIEW_DEPENDS="$deps" -t lego-worker-deps:dev004 poc/inputs
DOCKER_BUILDKIT=1 docker build --network none --platform linux/amd64 -f worker/Dockerfile --label "org.opencontainers.image.revision=$(git rev-parse HEAD)" --label "org.opencontainers.image.source=https://github.com/erland/mcp-lego-renderer" -t lego-worker:dev004 .
python3 tests/worker/linux_regression.py worker/output/cli
