# linux/amd64, official Node manifest pinned; same compiler/runtime major.
ARG NODE_IMAGE=node:22.23.1-bookworm-slim@sha256:8607a9064d4a571140998ae9e52a3b3fcf9cff361d04642d5971e6cd76d39e27
FROM ${NODE_IMAGE} AS build
WORKDIR /build
COPY service/package.json service/package-lock.json service/tsconfig.json ./
RUN sha256sum package-lock.json > /tmp/lego-lock.sha && npm ci --ignore-scripts --no-audit --no-fund
COPY service/src ./src
RUN npm run build && npm prune --omit=dev --ignore-scripts --no-audit --no-fund && sha256sum -c /tmp/lego-lock.sha
COPY service/migrations ./migrations

# Shared minimal Ubuntu runtime; no renderer dependencies.
# Identical to the verified IMP-001B dispatcher base.
FROM ubuntu@sha256:562111b88caa79c71391c0c4d3c2114a7d5c35915c20561fd893cb1e07929e6b AS runtime
USER root
COPY poc/inputs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
RUN rm -f /etc/apt/sources.list /etc/apt/sources.list.d/* && \
    printf 'Types: deb\nURIs: https://snapshot.ubuntu.com/ubuntu/20261209T000000Z\nSuites: noble noble-updates noble-security noble-backports\nComponents: main universe restricted multiverse\nSigned-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg\nCheck-Valid-Until: no\n' > /etc/apt/sources.list.d/snapshot.sources && \
    printf 'Acquire::Retries "5";\nAcquire::https::Timeout "30";\n' > /etc/apt/apt.conf.d/80-render-retries && \
    printf '%s\n' '#!/bin/sh' 'set -eu' 'attempt=1' 'while ! "$@"; do' '  [ "$attempt" -lt 3 ] || exit 1' '  sleep "$((attempt * 15))"' '  attempt=$((attempt + 1))' 'done' > /usr/local/bin/retry-apt && chmod 755 /usr/local/bin/retry-apt && \
    retry-apt apt-get -o APT::Update::Error-Mode=any update && \
    DEBIAN_FRONTEND=noninteractive retry-apt apt-get install -y --no-install-recommends libc6=2.39-0ubuntu8.13 libc-bin=2.39-0ubuntu8.13 ca-certificates libatomic1 libstdc++6 python3 python3-venv && \
    test "$(dpkg-query -W -f='${Version}' libc6)" = '2.39-0ubuntu8.13' && \
    test "$(dpkg-query -W -f='${Version}' libc-bin)" = '2.39-0ubuntu8.13' && \
    rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*.deb && \
    useradd --uid 10001 --create-home renderer

# Generate from the exact already verified renderer library, offline. The
# build-stage retains full geometry; no geometry enters the final API.
FROM lego-worker:dev004 AS validated-library
USER root
COPY service/preflight/ldraw_index.py service/preflight/generate_index.py /app/renderer/
RUN --network=none python3 -I -B /app/renderer/generate_index.py /opt/ldraw /index-output && \
    python3 -I -B /app/renderer/generate_index.py /opt/ldraw /index-repeat && \
    diff -r /index-output /index-repeat && rm -rf /index-repeat
FROM runtime AS api
ARG RELEASE_REVISION
USER root
COPY --from=validated-library /index-output/ldraw /opt/ldraw
COPY --from=validated-library /index-output/ldraw-index.sha256 /app/renderer/ldraw-index.sha256
COPY --from=validated-library /app/renderer/__init__.py /app/renderer/core.py /app/renderer/ldraw_index.py /app/renderer/
COPY service/preflight/inspect_index.py /app/renderer/inspect_upload.py
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /usr/local/LICENSE /usr/local/share/doc/node/LICENSE
COPY --from=build /build/dist /srv/lego/dist
COPY --from=build /build/node_modules /srv/lego/node_modules
COPY --from=build /build/package.json /srv/lego/package.json
RUN node --version && python3 --version && test -s /opt/ldraw/validation-index.json && test ! -e /opt/ldraw/parts && test ! -e /opt/ldraw/p && test ! -e /opt/modal && test ! -e /app/renderer/worker.py && mkdir -p /private && chown 10001:10001 /private && chmod 700 /private
RUN printf '%s\n' "$RELEASE_REVISION" | grep -Eq '^[a-f0-9]{40}$' && printf '%s\n' "$RELEASE_REVISION" > /srv/lego/revision
WORKDIR /srv/lego
ENV NODE_ENV=production HOME=/tmp LEGO_PYTHON=/usr/bin/python3 LEGO_INSPECT_SCRIPT=/app/renderer/inspect_upload.py LEGO_LDRAW_DIR=/opt/ldraw LEGO_PRIVATE_STORAGE=/private
USER 10001:10001
ENTRYPOINT ["node"]
CMD ["dist/main.js"]
EXPOSE 3000

# Same runtime and dispatcher instructions as IMP-001B.
FROM runtime AS dispatcher
ARG RELEASE_REVISION
USER root
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /usr/local/LICENSE /usr/local/share/doc/node/LICENSE
RUN node --version && test ! -e /opt/ldraw && ! command -v npm && ! dpkg-query -W ldview-qt5 2>/dev/null && mkdir -p /private /srv/lego && chown 10001:10001 /private && chmod 700 /private
COPY --from=build /build/dist /srv/lego/dist
COPY --from=build /build/node_modules /srv/lego/node_modules
COPY --from=build /build/package.json /srv/lego/package.json
COPY --from=build /build/migrations /srv/lego/migrations
COPY service/modal_controller.py /srv/lego/modal_controller.py
COPY service/modal-requirements.txt /srv/lego/modal-requirements.txt
# Match Blender Workspace's pinned SDK. Ubuntu packages use the existing signed snapshot.
RUN python3 -m venv /opt/modal && /opt/modal/bin/pip install --no-cache-dir --only-binary=:all: --report /srv/lego/modal-install-report.json -r /srv/lego/modal-requirements.txt && \
    /opt/modal/bin/pip check && /opt/modal/bin/python -c "import modal; from importlib.metadata import version; assert version('modal') == '1.4.1'"
RUN printf '%s\n' "$RELEASE_REVISION" | grep -Eq '^[a-f0-9]{40}$' && printf '%s\n' "$RELEASE_REVISION" > /srv/lego/revision
WORKDIR /srv/lego
ENV NODE_ENV=production HOME=/tmp LEGO_PRIVATE_STORAGE=/private
USER 10001:10001
ENTRYPOINT ["node"]
CMD ["dist/dispatch-main.js"]
