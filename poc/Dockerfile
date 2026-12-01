# Candidate base; resolve immutable digest before completion.
ARG BASE_IMAGE=ubuntu:24.04
FROM ${BASE_IMAGE}
ARG LDVIEW_SHA256
ARG LDRAW_SHA256
ARG APT_SNAPSHOT=20261130T000000Z
COPY inputs/ldview-qt5_4.7-ubuntu-24.04.amd64.deb /tmp/ldview.deb
COPY inputs/complete.zip /tmp/complete.zip
RUN test -n "$LDVIEW_SHA256" && test -n "$LDRAW_SHA256" && \
    echo "$LDVIEW_SHA256  /tmp/ldview.deb" | sha256sum -c - && \
    echo "$LDRAW_SHA256  /tmp/complete.zip" | sha256sum -c - && \
    apt-get -o APT::Snapshot="$APT_SNAPSHOT" update && DEBIAN_FRONTEND=noninteractive apt-get -o APT::Snapshot="$APT_SNAPSHOT" install -y --no-install-recommends /tmp/ldview.deb xvfb xauth libgl1-mesa-dri python3 python3-pil unzip && \
    unzip -q /tmp/complete.zip -d /opt && test -s /opt/ldraw/LDConfig.ldr && \
    dpkg-query -W "$(dpkg-deb -f /tmp/ldview.deb Package)" && rm -rf /var/lib/apt/lists/* /tmp/ldview.deb /tmp/complete.zip
RUN useradd -m renderer
COPY fixtures /poc/fixtures
COPY run.py /poc/run.py
USER renderer
ENV LIBGL_ALWAYS_SOFTWARE=1
ENTRYPOINT ["python3", "/poc/run.py", "--library", "/opt/ldraw", "--output", "/out"]
