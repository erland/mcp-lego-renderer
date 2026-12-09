# Ubuntu 24.04 image digest observed in CI run 46589318425.
ARG BASE_IMAGE=ubuntu@sha256:562111b88caa79c71391c0c4d3c2114a7d5c35915c20561fd893cb1e07929e6b
FROM ${BASE_IMAGE}
ARG LDVIEW_SHA256=f5527d42fdf56e64a66853c6f36c50139241728bb2c3255f880d8e8b9660d7ad
ARG LDRAW_SHA256=5aa29ab0e89f8956922eb3ccee8bdc98b99c1b51f2766ca3419315b9ad210241
ARG APT_SNAPSHOT=20261209T000000Z
COPY inputs/ldview-qt5_4.7-ubuntu-24.04.amd64.deb /tmp/ldview.deb
COPY inputs/complete.zip /tmp/complete.zip
# Host CA bundle bootstraps HTTPS only; install signed snapshot's CA package below.
COPY inputs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
RUN printf 'Acquire::Retries "5";\nAcquire::https::Timeout "30";\n' > /etc/apt/apt.conf.d/80-render-retries && \
    printf '%s\n' '#!/bin/sh' 'set -eu' 'attempt=1' 'while ! "$@"; do' '  if [ "$attempt" -ge 3 ]; then echo "APT snapshot operation failed after $attempt attempts" >&2; exit 1; fi' '  echo "APT snapshot operation failed (attempt $attempt/3); retrying" >&2' '  sleep "$((attempt * 15))"' '  attempt=$((attempt + 1))' 'done' > /usr/local/bin/retry-apt && chmod 755 /usr/local/bin/retry-apt
RUN test -n "$LDVIEW_SHA256" && test -n "$LDRAW_SHA256" && \
    echo "$LDVIEW_SHA256  /tmp/ldview.deb" | sha256sum -c - && \
    echo "$LDRAW_SHA256  /tmp/complete.zip" | sha256sum -c - && \
    rm -f /etc/apt/sources.list /etc/apt/sources.list.d/* && \
    printf 'Types: deb\nURIs: https://snapshot.ubuntu.com/ubuntu/%s\nSuites: noble noble-updates noble-security noble-backports\nComponents: main universe restricted multiverse\nSigned-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg\nCheck-Valid-Until: no\n' "$APT_SNAPSHOT" > /etc/apt/sources.list.d/snapshot.sources && \
    retry-apt apt-get -o APT::Update::Error-Mode=any update && DEBIAN_FRONTEND=noninteractive retry-apt apt-get install -y --no-install-recommends libc6=2.39-0ubuntu8.13 libc-bin=2.39-0ubuntu8.13 libdbus-1-3=1.14.10-4ubuntu4.2 ca-certificates /tmp/ldview.deb xvfb xauth libgl1-mesa-dri python3 python3-pil unzip && \
    test "$(dpkg-query -W -f='${Version}' libc6)" = '2.39-0ubuntu8.13' && \
    test "$(dpkg-query -W -f='${Version}' libc-bin)" = '2.39-0ubuntu8.13' && \
    test "$(dpkg-query -W -f='${Version}' libdbus-1-3)" = '1.14.10-4ubuntu4.2' && \
    unzip -q /tmp/complete.zip -d /opt && test -s /opt/ldraw/LDConfig.ldr && \
    dpkg-query -W "$(dpkg-deb -f /tmp/ldview.deb Package)" && rm -rf /var/lib/apt/lists/* /tmp/ldview.deb /tmp/complete.zip
RUN useradd -m renderer
COPY fixtures /poc/fixtures
COPY run.py /poc/run.py
USER renderer
ENV LIBGL_ALWAYS_SOFTWARE=1
ENTRYPOINT ["python3", "/poc/run.py", "--library", "/opt/ldraw", "--output", "/out"]
