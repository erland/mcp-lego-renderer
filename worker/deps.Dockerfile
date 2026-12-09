ARG BASE_IMAGE=ubuntu@sha256:562111b88caa79c71391c0c4d3c2114a7d5c35915c20561fd893cb1e07929e6b
FROM $BASE_IMAGE
ARG LDVIEW_DEPENDS
COPY ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
RUN test -n "$LDVIEW_DEPENDS" && \
    printf 'Acquire::Retries "5";\nAcquire::https::Timeout "30";\n' > /etc/apt/apt.conf.d/80-render-retries && \
    printf '%s\n' '#!/bin/sh' 'set -eu' 'attempt=1' 'while ! "$@"; do' '  [ "$attempt" -lt 3 ] || exit 1' '  sleep "$((attempt * 15))"' '  attempt=$((attempt + 1))' 'done' > /usr/local/bin/retry-apt && chmod 755 /usr/local/bin/retry-apt && \
    retry-apt apt-get -o APT::Update::Error-Mode=any update && DEBIAN_FRONTEND=noninteractive retry-apt apt-get upgrade -y --no-install-recommends && \
    DEBIAN_FRONTEND=noninteractive retry-apt apt-get install -y --no-install-recommends ca-certificates libatomic1 xvfb xauth libgl1-mesa-dri python3 python3-pil unzip python3-reportlab poppler-utils && \
    DEBIAN_FRONTEND=noninteractive retry-apt apt-get satisfy -y --no-install-recommends "$LDVIEW_DEPENDS" && \
    rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*.deb && \
    useradd --uid 10001 --create-home renderer
