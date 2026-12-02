# Första release v0.1.0 – ägarbegränsad privat pilot

Beslut 2026-12-02: behåll publikt GitHub-repo, ingen egen programvarulicens väljs ännu, privata GHCR-images, egen server, endast ägaren. Ingen extern distribution eller Modal-import i DEV-012B. Detta är inte ett generellt licensundantag eller ett godkännande av skarp release. Tredjepartsunderlaget och kvarstående skyldigheter i third-party.md bevaras; om leverantörer eller andra mottagare får binärkopior måste tillämpliga krav bedömas före överföring. Fullständiga motsvarande källkodsarkiv och definitivt licensval hanteras före extern distribution, inte som generell pilotspärr när ägaren bedömt att den avgränsade användningen uppfyller gällande villkor. Ägarens tidigare besked gäller Agent Workspace; inga nya rättigheter till tredjepartskod antas.

## Steg 1 – förbered privata GHCR-paket, endast efter separat beslut att gå vidare

Detta förbereder paketbehörigheter med en harmlös kontrollimage (ingen LEGO-kod, tredjepartsbinär, licensierat delbibliotek eller hemlighet). Kör inte nu inom DEV-012A. De tre paketen måste finnas och vara privata före publicering av riktiga images; för att undvika oavsiktlig publicering förlitar vi oss inte enbart på GHCR:s privata standard. Kontrollera befintliga paket först. Om något är publikt eller ägarskapet/åtkomsten är oklar: stoppa, inga produktionsimages. Ändra inte synlighet på andras paket.

1. I det egna GitHub-kontot, skapa tillfällig PAT classic med nödvändigt write:packages för bootstrap (undvik onödigt repo-scope); logga in interaktivt med Docker, skriv token i lösenordsprompten. Inga tokens i repo, kommandoradsargument eller chatt. Använd helst tillfällig DOCKER_CONFIG i privat katalog; radera den efter logout.
2. För nya paket, skapa och pusha endast den harmlösa marker-taggen. Exempel i lokal Bash med Docker, efter login:

```bash
work=$(mktemp -d)
printf 'Private LEGO pilot access check\n' > "$work/marker.txt"
printf 'FROM scratch\nCOPY marker.txt /pilot-access-check\n' > "$work/Dockerfile"
docker build --platform linux/amd64 -t lego-pilot-access-check "$work"
for role in api dispatcher renderer; do
  image="ghcr.io/erland/mcp-lego-renderer-$role:pilot-access-check"
  docker tag lego-pilot-access-check "$image"
  docker push "$image" || break
done
rm -rf "$work"
docker logout ghcr.io
```

Skapa inte om en befintlig marker-tag utan att verifiera dess innehåll och package settings. Återkalla bootstrap-token efteråt. Om en ny package skapats men saknar korrekt privata behörigheter, stoppa innan release.
3. I GitHub package settings för varje paket: visibility Private, avaktivera Inherit access from source repository, inga andra läsare/team, endast ägaren; Manage Actions access: endast erland/mcp-lego-renderer med den åtkomst som krävs för workflow push. Kontrollera även att externa workflows och Codespaces inte ges åtkomst. Granska Actions settings för repot; tillåt avsett workflow med packages:write och contents:write i publish-jobbet. Dessa ACL-kontroller är ägarens manuella ansvar, inte något CI kan bevisa. Spara inte skärmbilder med credentials i offentligt repo.
4. Verifiera autentiserad läsning av marker för alla tre och anonym nekad läsning. Releasejobbet upprepar båda kontrollerna före någon produktionspush, före varje push och verifierar anonym nekad läsning av den publicerade digestreferensen. HTTP-fel/okänd åtkomst blockerar; nätverksfel räknas inte som privat. Ändra inte ACL under release. Efter release kontrollera faktiska inställningar på nytt; verifiera även anonym pull och autentiserad pull från egen server. Om privatkontroll misslyckas: stoppa, hantera som möjlig exponeringsincident, granska ACL och eventuella redan publicerade digests; ingen deployment och ingen automatisk ompublicering.

## Steg 2 – separat godkännande av skarp release

Först efter grön DEV-012A-verifiering, merge till main, kontroll av exakt main SHA, granskning av resterande MEDIUM/LOW och tillämpliga licensvillkor för ägarens eget bruk, bekräftade privata paket och eget användningsområde, sätt i repository Settings → Secrets and variables → Actions → Variables:

- LEGO_RELEASE_SCOPE=owner-private-pilot
- LEGO_PILOT_APPROVED=1
- LEGO_PILOT_APPROVED_REVISION=den exakta godkända main-commitens SHA

De tre variablerna är ett avsiktligt operatörsgodkännande av revision, privat åtkomst, begränsade mottagare, tillämpliga licensförpliktelser och återstående säkerhetsrisk. Sätt inte variablerna redan i DEV-012A. Tidigare LEGO_DISTRIBUTION_APPROVED/-REVISION är inte längre accepterade för denna pilot; extern distribution är avstängd i workflow och kräver en separat ändring med fullgjorda distributionskrav. Ingen automatisk legal approval.

Publicera därefter manuellt GitHub Release v0.1.0 från den godkända main-commiten. Samtliga regressioner och ny skanning måste passera. Ingen latest eller överskrivning. Manifestet innehåller releaseScope=owner-private-pilot och anonymousPullDenied=true samt tre digests. Manifestmetadata ligger i det publika repot/releasen; inga image-arkiv eller tokens publiceras där. CI-artifacts i publikt repo är inte privat arkiv för hemligheter. Ta bort/avaktivera pilotgodkännandet efter release, spara underlaget privat. Gå vidare med installationsguiden, endast eget Google-konto i allowlist, admission/dispatch 0; ingen Modal.

## Källor och begränsningar

- GitHub package visibility/ACL: https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility
- GHCR: https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry
- GPL eget bruk/distribution: https://www.gnu.org/licenses/gpl-faq.html#InternalDistribution

Anonym nekad åtkomst är ett extra tekniskt skydd, inte bevis på att inga andra autentiserade användare har åtkomst eller att en framtida ACL-ändring inte kan exponera images. Det är därför ägaren granskar privata ACL före och efter release. Om en autentiserad push lyckas men efterkontrollen misslyckas kan just den imagen redan ha skrivits; stoppa och utred, ingen deploy. Ingen live registry-kontroll, bootstrap eller publicering görs i DEV-012A.
