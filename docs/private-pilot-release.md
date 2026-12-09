# Release och privat pilotinstallation med publika GHCR-images

Repo och images är publikt åtkomliga enligt ägarens beslut, medan den installerade tjänsten fortfarande är en privat pilot (Google OAuth, explicit e-postallowlist, privat DB och filer). Ingen egen open-source-licens tilldelas genom detta. Ingen Modal-livekörning före separat godkännande.

## Första release efter merge

1. Kontrollera grön PR/main. Granska gärna senaste separata säkerhetsrapporten; den är inte ett releasevillkor. Ägaren ansvarar manuellt för tredjepartslicenser, attribution, notices och eventuell motsvarande källåtkomst för exakt distribuerade komponenter. Distribuera inte om kraven inte kan säkerställas. Befintliga licenstexter i komponenterna och gamla publicerade källassets behålls.
2. Skapa en GitHub Release från main med en ny oanvänd tag innehållande releasekontrakt 4. Retry av äldre kontraktstaggar blockeras; flytta inte taggar.
3. [Release verified images](https://github.com/erland/mcp-lego-renderer/actions/workflows/release-images.yml) verifierar exakt taggad revision: service-regressioner, färskt produktionsbygge en gång och verkliga funktionella tester/Compose på exakt de images som publiceras. Ingen Trivy/npm audit eller scannerbaserad releasespärr. Ingen automatisk source- eller licensgrind, källinventeringsbaseline eller nya source-assets.
4. Push tre images, verifiera remote manifest/config digest mot testat lokalt image-ID, publicera release-manifest.json sist. Befintliga taggar skrivs inte över. Ingen latest.
5. Kontrollera anonym pull och matchande digests för de tre publika GHCR-paketen. Workflowet ändrar inte synlighet. Om paket ännu är privat, ändra synlighet först efter separat ägarbeslut och säkerställd licensuppfyllelse. Coolify behöver ingen PAT för publika paket.

## Uppgradera i Coolify

- Skapa en Git-baserad Docker Compose application från repo main och compose.yaml. Disable auto-deploy. Sätt LEGO_VERSION till godkänd tag. Ingen källkodsbuild i Coolify. Initialt admission/dispatch av. Följ installation.md.
- Nästa gång: publicera ny release, kontrollera gröna jobb och att release-manifest finns. Stäng admission, dränera/cancella pågående jobb, stoppa dispatcher, ta konsistent backup, ändra endast LEGO_VERSION och redeploy. Säkerställ att migrate återskapas och exit 0 före API. Håll alla secrets/DB-konfiguration och persistent lagring. Starta inte dispatch automatiskt. Vid aktiv admission/dispatch hämtas manifestet för versionen vid startup; revision och fasta image-referenser kontrolleras; renderer körs per digest.
- Compose på main är versionsbundet; storage v2 kräver ny kompatibel image och eventuell offline-migrering. Kontrollera eventuell förändring av dess krav före uppgradering/rollback. Ändra inte version till latest eller låt en main-push driftsätta automatiskt. För strikt digest-pinning går API/dispatcher att override:a med manifestets fullständiga digest-URI:er. Normal versionstag är låst av projektets no-overwrite-policy men en GHCR-admin skulle tekniskt kunna flytta den.

## Omkörning och felsökning

Efter merge: Actions → Release verified images → Run workflow → main → release_tag (publicerad ny kontraktstag). Omkörning bygger exakt taggad kod. Befintliga produktions-tags skrivs aldrig över. Vid partiell image-push, välj ny release efter utredning. Om registry svarar access denied, kontrollera Actions access på package settings. Publiceringsjobbet använder GITHUB_TOKEN med packages:write; inga egna PAT i workflowet.

CI innehåller registryfria positiva/negativa releasekontroller, faktisk Compose, PostgreSQL, PNG/PDF och versionsmanifesttest. Trivy/npm audit körs endast i [Weekly published-image security](https://github.com/erland/mcp-lego-renderer/actions/workflows/weekly-security.yml) varje måndag 06:23 UTC eller manuellt. Välj release_tag för äldre driftsatt version. HIGH/CRITICAL och scannerfel syns som failed security-run, rapporter sparas 30 dagar. Ingen release- eller CI-scan; en ny release kan innehålla oupptäckta sårbarheter tills nästa skanning. Äldre release-manifest kan innehålla securityReportSha256; nya kontrakt 4 kräver inte fältet. Live GHCR-publicering, Coolify och Modal är separata acceptanspunkter; en PR ändrar inget av dem.
