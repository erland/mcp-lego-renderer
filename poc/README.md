# DEV-001 – verifierad Linux PoC
LDView Qt5 4.7, Ubuntu 24.04 amd64, Xvfb och Mesa CPU. Se [verifieringen](../docs/dev-001-verification.md). Inga externa Modal-jobb.

Kör från projektroten i en Linux/Docker-miljö med nätåtkomst för byggfasen. Dockerfile innehåller låsta huvudberoenden och APT-snapshot. Samma checksummor i CI. Ingen nätåtkomst vid rendering.

```sh
mkdir -p poc/inputs poc/output
asset=ldview-qt5_4.7-ubuntu-24.04.amd64.deb
curl -fsSL "https://github.com/tcobbs/ldview/releases/download/v4.7/$asset" -o "poc/inputs/$asset"
curl -fsSL https://library.ldraw.org/library/updates/complete.zip -o poc/inputs/complete.zip
cp /etc/ssl/certs/ca-certificates.crt poc/inputs/ca-certificates.crt
docker build --platform linux/amd64 -f poc/Dockerfile -t lego-poc:dev001 poc
docker run --rm --platform linux/amd64 --network none --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD/poc/output:/out" lego-poc:dev001
```

Docker-build avvisar en avvikande kontrollsumma. Om complete.zip har uppdaterats måste den ursprungliga exakta arkivversionen återhämtas, eller låset ändras genom ett nytt verifierat beroendebeslut. Ändra inte hash för att kringgå ett fel. `model.png`, `ldview.log` och `report.json` skapas; i CI sparas dessutom källhashar, APT-snapshot och paketlista. Rapportens automatiska PASS ersätter inte visuell granskning. Negativtestet stoppar saknad direkt del, inte alla tänkbara fel i en obetrodd MPD. Produktionsmarginal, parser, licensdistribution och fullständig arkivering ingår i senare steg.
