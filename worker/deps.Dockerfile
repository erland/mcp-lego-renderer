ARG BASE_IMAGE=ubuntu@sha256:562111b88caa79c71391c0c4d3c2114a7d5c35915c20561fd893cb1e07929e6b
FROM $BASE_IMAGE
ARG APT_SNAPSHOT=20261209T000000Z
ARG LDVIEW_DEPENDS
COPY ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
RUN test -n "$LDVIEW_DEPENDS" && \
    rm -f /etc/apt/sources.list /etc/apt/sources.list.d/* && \
    printf 'Types: deb\nURIs: https://snapshot.ubuntu.com/ubuntu/%s\nSuites: noble noble-updates noble-security noble-backports\nComponents: main universe restricted multiverse\nSigned-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg\nCheck-Valid-Until: no\n' "$APT_SNAPSHOT" > /etc/apt/sources.list.d/snapshot.sources && \
    printf 'Acquire::Retries "5";\nAcquire::https::Timeout "30";\n' > /etc/apt/apt.conf.d/80-render-retries && \
    printf '%s\n' '#!/bin/sh' 'set -eu' 'attempt=1' 'while ! "$@"; do' '  [ "$attempt" -lt 3 ] || exit 1' '  sleep "$((attempt * 15))"' '  attempt=$((attempt + 1))' 'done' > /usr/local/bin/retry-apt && chmod 755 /usr/local/bin/retry-apt && \
    retry-apt apt-get -o APT::Update::Error-Mode=any update && \
    DEBIAN_FRONTEND=noninteractive retry-apt apt-get install -y --no-install-recommends libc6=2.39-0ubuntu8.13 libc-bin=2.39-0ubuntu8.13 libdbus-1-3=1.14.10-4ubuntu4.2 ca-certificates libatomic1 xvfb xauth libgl1-mesa-dri python3 python3-pil unzip python3-reportlab poppler-utils && \
    DEBIAN_FRONTEND=noninteractive retry-apt apt-get satisfy -y --no-install-recommends "$LDVIEW_DEPENDS" && \
    test "$(dpkg-query -W -f='${Version}' libc6)" = '2.39-0ubuntu8.13' && \
    test "$(dpkg-query -W -f='${Version}' libc-bin)" = '2.39-0ubuntu8.13' && \
    test "$(dpkg-query -W -f='${Version}' libdbus-1-3)" = '1.14.10-4ubuntu4.2' && \
    rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*.deb && \
    useradd --uid 10001 --create-home renderer
