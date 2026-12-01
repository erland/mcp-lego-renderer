# Extends the exact DEV-001 image built in this job; no change to DEV-001.
FROM lego-poc:dev001
USER root
ARG LPUB_SHA512
COPY lpub.AppImage /tmp/lpub.AppImage
COPY complete.zip /opt/official-complete.zip
RUN echo "5aa29ab0e89f8956922eb3ccee8bdc98b99c1b51f2766ca3419315b9ad210241  /opt/official-complete.zip" | sha256sum -c -
RUN test -n "$LPUB_SHA512" && echo "$LPUB_SHA512  /tmp/lpub.AppImage" | sha512sum -c - && \
    apt-get -o APT::Update::Error-Mode=any update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends poppler-utils libfuse2t64 libdbus-1-3 libnss3 libxss1 libasound2t64 fonts-dejavu-core && \
    chmod +x /tmp/lpub.AppImage && cd /opt && /tmp/lpub.AppImage --appimage-extract >/tmp/extract.log && mv squashfs-root lpub3d && \
    test -x /opt/lpub3d/AppRun && rm -f /tmp/lpub.AppImage && rm -rf /var/lib/apt/lists/*
COPY fixtures /pdf-poc/fixtures
COPY run.py /pdf-poc/run.py
COPY tests.py /pdf-poc/tests.py
ENV LDRAWDIR=/opt/ldraw LPUB3D_DISABLE_UPDATE_CHECK=1 LIBGL_ALWAYS_SOFTWARE=1
USER renderer
ENTRYPOINT ["python3","/pdf-poc/run.py","--output","/out"]
