# Konfiguration – Coolify

Källa: compose.yaml, deploy/env.example och service/src/main.ts. Följ installation.md. Hemligheter visas aldrig i detta dokument. Alla exempelvärden måste ersättas med dina faktiska värden.

| Variabel | Värde/källa | Hemlig |
|---|---|---|
| LEGO_API_IMAGE | release-manifest.json images.api.digest | Nej |
| LEGO_DISPATCH_IMAGE | images.dispatcher.digest | Nej |
| LEGO_WORKER_IMAGE | images.renderer.digest | Nej |
| LEGO_RENDERER_SOURCE_SHA256 | rendererSourceSha256 | Nej |
| LEGO_LDRAW_SHA256 | ldrawSha256 | Nej |
| LEGO_STORAGE_PATH | befintlig privat bounded persistent mount/katalog, uid/gid 10001, mode 0700 | Nej |
| LEGO_STORAGE_CAP_BYTES | faktisk max filesystemkapacitet, pilot 17179869184 | Nej |
| MIGRATION_DATABASE_URL | lego_migrate, endast migrate | Ja |
| DATABASE_URL | lego_runtime, endast API | Ja |
| AUTH_DATABASE_URL | lego_auth_runtime, endast API | Ja |
| MODAL_DATABASE_URL | lego_modal_runtime, API/worker | Ja |
| DISPATCH_DATABASE_URL | lego_dispatch_runtime, endast worker | Ja |
| PUBLIC_ORIGIN | https://din-domän, utan slutslash | Nej |
| GOOGLE_CLIENT_ID | Google web client | Nej |
| GOOGLE_CLIENT_SECRET | Google web client secret | Ja |
| GOOGLE_ALLOWED_EMAILS | kommaseparerade exakta verifierade mail, minst 1 | Personuppgift |
| OAUTH_ALLOWED_REDIRECT_URIS | exakta HTTPS callback-URI:er från MCP management, minst 1 | Nej |
| OAUTH_SIGNING_KEY | openssl genpkey -algorithm ED25519 -outform DER \| openssl base64 -A | Ja |
| MODAL_CREDENTIAL_ENCRYPTION_KEY | openssl rand -base64 32 | Ja |
| LEGO_NATIVE_ALLOWED_HOSTS | initialt tom, exakta verifierade filhostar senare | Nej |
| LEGO_TLS_PROXY_READY | 0 tills HTTPS-proxy verifierad, därefter 1 | Nej |
| LEGO_ENABLE_JOB_ADMISSION | 0 initialt | Nej |
| LEGO_ENABLE_MODAL_DISPATCH | 0 initialt | Nej |
| LEGO_MODAL_APP | lego-renderer, befintlig app hos användaren | Nej |
| COMPOSE_PROFILES | utelämnad initialt; dispatch först vid DEV-012C | Nej |

Google callback är PUBLIC_ORIGIN/auth/google/callback; MCP resource är PUBLIC_ORIGIN/mcp. Ingen wildcard i listor. Sessioner/grants återkallas vid ändrad normaliserad användar- eller redirectlista när API återskapas. Enbart container restart läser inte nya env-värden. Stoppa alla gamla repliker före ändring. Ändrad lista raderar inte modeller eller identiteter. Inga globala Modal-secrets, provider credentials eller GHCR write-token i Coolify. User tokens anges bara i privata settings/modal efter godkännande. Registry read-token för privata GHCR-images hanteras i registry configuration, inte som API-env.

GitHub Actions repository variables (inte Coolify): LEGO_DISTRIBUTION_APPROVED=1 och LEGO_DISTRIBUTION_APPROVED_REVISION=exakt godkänd main SHA först efter rättighets- och säkerhetsgranskning; ej satta av DEV-012A. Ny commit kräver ny approval. GHCR push använder GITHUB_TOKEN endast i release job. 
