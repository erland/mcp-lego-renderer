# Privat pilotrelease – automatisk imagepublicering

Publikt GitHub-repo, privata GHCR-images, egen server och endast ägaren. Ingen extern distribution eller egen licens ännu. Ingen Modal-import i DEV-012B. Granska tillämpliga tredjepartsvillkor och kvarvarande sårbarheter före godkännande; se [tredjepartsunderlag](../deploy/third-party.md). Att en image är privat är inte i sig ett licensundantag.

## Ny release

1. Kontrollera att main är grön och att du accepterar privat pilot, kvarstående säkerhetsrisker och tillämpliga licensvillkor. Om paket redan finns, kontrollera att de är privata och att endast avsedda konton/repository har åtkomst.
2. Välj GitHub Releases → Draft a new release, välj main och en ny versions-tag, t.ex. v0.5.1. Publicera releasen från ägarkontot. Taggen är version; VERSION används inte längre av releasekontrollen (historisk fil). Tidigare tre LEGO_PILOT/LEGO_RELEASE_SCOPE-variabler behövs inte. Ingen separat PAT för automatiskt bygge.
3. [Release verified images](https://github.com/erland/mcp-lego-renderer/actions/workflows/release-images.yml) kör regressioner för exakt taggad commit, rebuild, Compose, aktuell Trivy/npm audit och distributionsevidens. HIGH/CRITICAL blockerar. Endast releasejobbet har packages:write.
4. Vid första release skapar workflowet vid behov en harmlös marker (scratch-image med en textfil, ingen kod/licensierade resurser/credentials) med tag pilot-access-check. GHCR skapar nya paket privata som standard. Kontrollera autentiserad markerläsning och anonymt nekad åtkomst för alla tre innan produktionspush, även före varje push och efter varje digest. Oklara nätverksfel blockerar. En saknad marker eller nekad manifestläsning får endast leda till en inert marker-push; ingen riktig image förrän privata åtkomstkontroller passerat. Ingen ändring av befintlig package visibility. Om bootstrap inte går, skapa kontrollpaketen manuellt enligt felsökning nedan.
5. Vid full success bifogas release-manifest.json med tre digestreferenser. Verifiera package settings: Private, avaktivera Inherit access from source repository, inga oavsiktliga läsare/team/Codespaces, Manage Actions access endast avsett repo. GitHub-token kan automatiskt länka paket till publicerande repo. Anonymt nekad åtkomst är inte fullständig ACL-verifiering; granska särskilt åtkomst från offentliga repo/forks. Bekräfta autentiserad pull från egen server och anonym nekad pull innan installation. Ingen latest, ingen överskrivning. Manifestmetadata ligger i det publika repot; publicera inte tokens eller binärarkiv.

## Manuell omkörning av befintlig release (inklusive v0.5.0)

Efter merge av release-reparationen: Actions → Release verified images → Run workflow → branch **main** → release_tag **v0.5.0** → Run workflow. Den befintliga releasen måste vara publicerad, taggen måste vara giltig och peka på en commit i main-historiken. Workflowet använder aktuellt releasekontrollflöde men testar och bygger exakt den tidigare taggade koden; inga tags flyttas och ingen ny release behövs. Använd inte Re-run jobs för ett gammalt workflow som använder tidigare grind. Omskapade eller flyttade tags är inte ett sätt att uppgradera kod. Ägarens manuella körning är ett uttryckligt releasegodkännande.

Om någon versions-tag redan finns i GHCR vägrar workflowet att skriva över den. Vid partiell publicering: ingen installation; granska exakta digests och åtkomst, välj i första hand en ny releaseversion. Ingen automatisk radering eller överskrivning. Om release-eventet uteblir, använd manuell körning; kontrollera Actions settings och att workflowet är aktiverat.

## Felsökning av GHCR (endast vid blockerad automatisk bootstrap)

Om marker-push eller privatkontroll inte går: kontrollera Actions settings och package settings. Gör befintliga egna paket privata och avaktivera repo-arv, ge avsett repo nödvändig Actions-åtkomst. Vid behov skapa enbart inert marker manuellt med en tillfällig classic PAT med write:packages (interaktiv Docker-login, aldrig token i repo/chatt):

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

Skapa inte om en befintlig marker utan att kontrollera paketet. Återkalla PAT efteråt. Om privatkontroll efter push misslyckas kan just den imagen redan ha skrivits: stoppa och utred eventuell exponering. Ingen drift eller automatisk ompublicering. Verifiera ACL igen efter release; ändra inte ACL under pågående release.

## Källor och begränsningar

- https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry
- https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility
- https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows
- https://www.gnu.org/licenses/gpl-faq.html#InternalDistribution

Offline CI kan verifiera flöde, taggbindning, marker-bootstrap, säkerhetsgrindar och simulerade registry-svar, men inte den faktiska registry-ACL:n eller live GHCR-publiceringen. Actual release och Coolify-installation är separata ägaraktiviteter. Fullständig extern distribution är fortsatt inte godkänd.

CI uses the existing locked Ubuntu dependency-layer cache for actual PNG/PDF tests on the production worker runtime. Cold builds have bounded longer timeouts; the release candidate is rebuilt fresh and scanned before publication. No security gate is skipped on cache failure or timeout.
