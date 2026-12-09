#!/usr/bin/env bash
# Shared CI/release renderer build. Prepare once, reuse only weekly CI dependency cache.
set -euo pipefail
cd "$(dirname "$0")/.."
base=ubuntu@sha256:562111b88caa79c71391c0c4d3c2114a7d5c35915c20561fd893cb1e07929e6b
ldview=f5527d42fdf56e64a66853c6f36c50139241728bb2c3255f880d8e8b9660d7ad
ldraw=5aa29ab0e89f8956922eb3ccee8bdc98b99c1b51f2766ca3419315b9ad210241
for item in "$base" "$ldview" "$ldraw"; do
  grep -Fq "$item" worker/Dockerfile
done
prepare() {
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
  printf '%s\n' "$deps" > worker/output/ldview-depends.txt
  if [[ -n "${GITHUB_ENV:-}" ]]; then
    week=$(date -u +%G-W%V)
    key=$( { printf '%s\n' "$week"; sha256sum worker/deps.Dockerfile worker/deps.Dockerfile.dockerignore poc/inputs/ca-certificates.crt; printf '%s\n' "$base" "$ldview" "$deps"; } | sha256sum | cut -d' ' -f1 )
    printf 'DEPS_KEY=%s\n' "$key" >> "$GITHUB_ENV"
  fi
}
build() {
  deps="$(cat worker/output/ldview-depends.txt)"
  test -n "$deps"
  echo "$ldview  poc/inputs/ldview-qt5_4.7-ubuntu-24.04.amd64.deb" | sha256sum -c -
  echo "$ldraw  poc/inputs/complete.zip" | sha256sum -c -
  if [[ "${1:-}" == --ci-cache && -s /tmp/lego-worker-deps.tar ]]; then
    docker load -i /tmp/lego-worker-deps.tar
    echo "cache restored" > worker/output/cache.txt
  else
    docker build --platform linux/amd64 -f worker/deps.Dockerfile --build-arg BASE_IMAGE="$base" --build-arg LDVIEW_DEPENDS="$deps" -t lego-worker-deps:dev004 poc/inputs 2>&1 | tee worker/output/deps-build.log
    if [[ "${1:-}" == --ci-cache ]]; then
      docker save -o /tmp/lego-worker-deps.tar lego-worker-deps:dev004
      echo "cache populated" > worker/output/cache.txt
    fi
  fi
  docker run --rm --network none --entrypoint sh lego-worker-deps:dev004 -c 'test ! -e /opt/ldraw && ! dpkg-query -W ldview-qt5 2>/dev/null'
  DOCKER_BUILDKIT=1 docker build --network none --platform linux/amd64 -f worker/Dockerfile --label "org.opencontainers.image.revision=$(git rev-parse HEAD)" --label "org.opencontainers.image.source=https://github.com/erland/mcp-lego-renderer" -t lego-worker:dev004 . 2>&1 | tee worker/output/build.log
  docker image inspect lego-worker:dev004 --format '{{.Id}}' > worker/output/image-id.txt
  docker run --rm --network none --entrypoint cat lego-worker:dev004 /opt/renderer-provenance.json > worker/output/provenance.json
}
case "${1:-}" in
  prepare) [[ "$#" == 1 ]]; prepare ;;
  build) [[ "$#" == 2 && "$2" == --ci-cache ]]; build --ci-cache ;;
  '') [[ "$#" == 0 ]]; prepare; build ;;
  *) exit 2 ;;
esac
