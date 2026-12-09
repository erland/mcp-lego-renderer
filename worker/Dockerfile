# Build deps image separately; only Ubuntu dependency layer may be cached.
FROM lego-worker-deps:dev004
USER root
ARG BASE_IMAGE=ubuntu@sha256:562111b88caa79c71391c0c4d3c2114a7d5c35915c20561fd893cb1e07929e6b
ARG APT_SNAPSHOT=20261209T000000Z
ARG LDVIEW_SHA256=f5527d42fdf56e64a66853c6f36c50139241728bb2c3255f880d8e8b9660d7ad
ARG LDRAW_SHA256=5aa29ab0e89f8956922eb3ccee8bdc98b99c1b51f2766ca3419315b9ad210241
# Read-only BuildKit context mounts; the verified archives never enter a layer.
RUN --mount=type=bind,source=poc/inputs/ldview-qt5_4.7-ubuntu-24.04.amd64.deb,target=/tmp/ldview.deb,readonly \
    --mount=type=bind,source=poc/inputs/complete.zip,target=/tmp/complete.zip,readonly \
    --network=none echo "$LDVIEW_SHA256  /tmp/ldview.deb" | sha256sum -c - && \
    echo "$LDRAW_SHA256  /tmp/complete.zip" | sha256sum -c - && \
    dpkg -i /tmp/ldview.deb && \
    apt-get check && \
    unzip -q /tmp/complete.zip -d /opt && test -s /opt/ldraw/LDConfig.ldr
COPY renderer /app/renderer
RUN BASE_IMAGE="$BASE_IMAGE" APT_SNAPSHOT="$APT_SNAPSHOT" LDVIEW_SHA256="$LDVIEW_SHA256" LDRAW_SHA256="$LDRAW_SHA256" python3 -c 'import json,os,subprocess; keys=("BASE_IMAGE","APT_SNAPSHOT","LDVIEW_SHA256","LDRAW_SHA256"); p={k.lower():os.environ[k] for k in keys}; p["packages"]=subprocess.check_output(["dpkg-query","-W","ldview-qt5","python3","python3-reportlab","python3-pil","poppler-utils","xvfb","libgl1-mesa-dri"],text=True).splitlines(); open("/opt/renderer-provenance.json","w").write(json.dumps(p,sort_keys=True))' && \
    mkdir -p /in /out && chown renderer:renderer /out
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 LIBGL_ALWAYS_SOFTWARE=1 LDRAWDIR=/opt/ldraw HOME=/tmp
USER 10001:10001
ENTRYPOINT ["python3","-m","renderer.worker"]
