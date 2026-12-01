# DEV-001 – lokal Linux PoC (ej färdigverifierad)
Vald kandidat: LDView Qt5 4.7 för Ubuntu 24.04 amd64, Xvfb och Mesa CPU. OSMesa är ett alternativ; Qt5 väljs för att undvika rapporterat EGL/OSMesa-problem i 4.7. Ingen Modal.

1. Hämta exakt `ldview-qt5_4.7-ubuntu-24.04.amd64.deb` från https://tcobbs.github.io/ldview/Downloads.html och officiell `complete.zip` från https://library.ldraw.org/updates. Placera i `poc/inputs/`. Dokumentera faktisk LDraw-release, ursprung, verifierade SHA-256 och licensfiler. Använd inte ett uppdaterat bibliotek under samma hash. LDView är GPL-licensierat; bevara upstream-villkor. LDraws dellicenser kan variera (CC BY 4.0 m.fl.); kontrollera den faktiska releasens villkor innan distribution. Ingen tredjepartskod eller geometri distribueras här.
2. Välj verifierad Ubuntu 24.04 amd64 image-digest och betrodda SHA-256-värden för båda arkiven. Kör från projektroten (ersätt miljövariabler med verkliga värden):

```sh
docker build --platform linux/amd64 -f poc/Dockerfile \
  --build-arg BASE_IMAGE="ubuntu@sha256:$BASE_DIGEST" \
  --build-arg LDVIEW_SHA256="$LDVIEW_SHA256" \
  --build-arg LDRAW_SHA256="$LDRAW_SHA256" -t lego-poc:dev001 poc
mkdir -p poc/output
# Ge containerns icke-root-användare skrivbehörighet via aktuell värd-UID.
docker run --rm --platform linux/amd64 --network none --user "$(id -u):$(id -g)" \
  -e HOME=/tmp -v "$PWD/poc/output:/out" lego-poc:dev001
```

3. Inspektera `model.png`: blå grundplatta, röd 2x2 och gul 1x2, den gula är roterad 90° via delmodellen. Justera fixture om visuell kontroll visar fel. `report.json` visar automatiska kontroller, kommando, tid och bildhash, inte slutlig PASS. Spara även image-digest, installerade paketversioner, bibliotekets hash/version och granskningsresultat. Dockerfilens apt-beroenden är ännu inte låsta till snapshot; detta kvarstår för full reproducerbarhet.

Negativtestet stoppar saknad direkt del före rendering. Det är en fixture-specifik gate, inte en fullständig parser; transitiva referenser, cykler, säkerhet och resursgränser ingår i DEV-003. Automatiska färgkontroller är heuristiska, inte bevis för korrekt rotation eller komplett geometri. Ingen faktisk rendering har utförts i denna session.

Källor: https://github.com/tcobbs/ldview/releases ; https://trevorsandy.github.io/lpub3d/assets/docs/ldview/Help.html ; https://forums.ldraw.org/thread-29534-post-60661.html ; https://library.ldraw.org/updates
