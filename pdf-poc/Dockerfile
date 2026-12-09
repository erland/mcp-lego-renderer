# Same verified DEV-001 base, ordinary signed Ubuntu archives.
FROM lego-poc:dev001
USER root
RUN retry-apt apt-get -o APT::Update::Error-Mode=any update && DEBIAN_FRONTEND=noninteractive retry-apt apt-get install -y --no-install-recommends python3-reportlab poppler-utils && rm -rf /var/lib/apt/lists/*
COPY fixtures /pdf-poc/fixtures
COPY run.py tests.py /pdf-poc/
ENV LDRAWDIR=/opt/ldraw LIBGL_ALWAYS_SOFTWARE=1
USER renderer
ENTRYPOINT ["python3","/pdf-poc/run.py","--output","/out"]
