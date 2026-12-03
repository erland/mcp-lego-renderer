# linux/amd64, official Node manifest pinned; same compiler/runtime major.
ARG NODE_IMAGE=node:22.23.1-bookworm-slim@sha256:8607a9064d4a571140998ae9e52a3b3fcf9cff361d04642d5971e6cd76d39e27
FROM ${NODE_IMAGE} AS build
WORKDIR /build
COPY service/package.json service/package-lock.json service/tsconfig.json ./
RUN sha256sum package-lock.json > /tmp/lego-lock.sha && npm ci --ignore-scripts --no-audit --no-fund
COPY service/src ./src
RUN npm run build && npm prune --omit=dev --ignore-scripts --no-audit --no-fund && sha256sum -c /tmp/lego-lock.sha
COPY service/migrations ./migrations

# Reuse the already validated Python and official library from the locked worker.
# The API is not the rendering execution environment.
FROM lego-worker:dev004 AS api
ARG RELEASE_REVISION
USER root
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /usr/local/LICENSE /usr/local/share/doc/node/LICENSE
COPY --from=build /build/dist /srv/lego/dist
COPY --from=build /build/node_modules /srv/lego/node_modules
COPY --from=build /build/package.json /srv/lego/package.json
RUN node --version && python3 --version && test -s /opt/ldraw/LDConfig.ldr && mkdir -p /private && chown 10001:10001 /private && chmod 700 /private
RUN printf '%s\n' "$RELEASE_REVISION" | grep -Eq '^[a-f0-9]{40} NODE_ENV=production HOME=/tmp LEGO_PYTHON=/usr/bin/python3 LEGO_INSPECT_SCRIPT=/app/renderer/inspect_upload.py LEGO_LDRAW_DIR=/opt/ldraw LEGO_PRIVATE_STORAGE=/private
USER 10001:10001
ENTRYPOINT ["node"]
CMD ["dist/main.js"]
EXPOSE 3000

# Use the validated Ubuntu dependency layer without LDView or LDraw.
FROM lego-worker-deps:dev004 AS dispatcher
ARG RELEASE_REVISION
USER root
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /usr/local/LICENSE /usr/local/share/doc/node/LICENSE
RUN node --version && test ! -e /opt/ldraw && ! command -v npm && ! dpkg-query -W ldview-qt5 2>/dev/null && mkdir -p /private /srv/lego && chown 10001:10001 /private && chmod 700 /private
COPY --from=build /build/dist /srv/lego/dist
COPY --from=build /build/node_modules /srv/lego/node_modules
COPY --from=build /build/package.json /srv/lego/package.json
COPY --from=build /build/migrations /srv/lego/migrations
WORKDIR /srv/lego
ENV NODE_ENV=production HOME=/tmp LEGO_PRIVATE_STORAGE=/private
USER 10001:10001
ENTRYPOINT ["node"]
CMD ["dist/dispatch-main.js"]
 && printf '%s\n' "$RELEASE_REVISION" > /srv/lego/revision
WORKDIR /srv/lego
ENV NODE_ENV=production HOME=/tmp LEGO_PYTHON=/usr/bin/python3 LEGO_INSPECT_SCRIPT=/app/renderer/inspect_upload.py LEGO_LDRAW_DIR=/opt/ldraw LEGO_PRIVATE_STORAGE=/private
USER 10001:10001
ENTRYPOINT ["node"]
CMD ["dist/main.js"]
EXPOSE 3000

# Use the validated Ubuntu dependency layer without LDView or LDraw.
FROM lego-worker-deps:dev004 AS dispatcher
ARG RELEASE_REVISION
USER root
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /usr/local/LICENSE /usr/local/share/doc/node/LICENSE
RUN node --version && test ! -e /opt/ldraw && ! command -v npm && ! dpkg-query -W ldview-qt5 2>/dev/null && mkdir -p /private /srv/lego && chown 10001:10001 /private && chmod 700 /private
COPY --from=build /build/dist /srv/lego/dist
COPY --from=build /build/node_modules /srv/lego/node_modules
COPY --from=build /build/package.json /srv/lego/package.json
COPY --from=build /build/migrations /srv/lego/migrations
RUN printf '%s\n' "$RELEASE_REVISION" | grep -Eq '^[a-f0-9]{40} NODE_ENV=production HOME=/tmp LEGO_PRIVATE_STORAGE=/private
USER 10001:10001
ENTRYPOINT ["node"]
CMD ["dist/dispatch-main.js"]
 && printf '%s\n' "$RELEASE_REVISION" > /srv/lego/revision
WORKDIR /srv/lego
ENV NODE_ENV=production HOME=/tmp LEGO_PRIVATE_STORAGE=/private
USER 10001:10001
ENTRYPOINT ["node"]
CMD ["dist/dispatch-main.js"]
