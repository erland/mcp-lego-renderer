# DEV-012B-DOWNLOAD-01 – verification plan
Implementation starts from main 47c7ffab467a60830222fe0def3d5d484c23bb71; PR #12 had five successful CI runs (47625467561, 47625467521, 47625467567, 47625467547, 47625467540). This records previous implementation evidence, not PASS for this step.

Reference design: Agent Workspace c973c46c9bea62fdb953233b8c8230d789d352fc (artifact-download.ts and artifact-handoff.md); Blender Workspace 35266454940841395a0ae8400d278b3bc666fb83 (DEV-052/057). New implementation using LEGO's owner-isolated storage and OAuth grants, no source code copied.

Required:
- Service unit tests: fixed clock, HMAC tampering (owner/id/kind/digest/grant/expiry), cross-origin/key, exact expiry, malformed and oversized token.
- PostgreSQL/real HTTP/MCP + worker fixtures: anonymous byte-identical download of actual original and PNG/PDF/CSV/JSON outputs; foreign issuance denied; read scope sufficient; no auth denied; duplicate query rejected; grant revoke; policy A→B→A; corruption and symlink rejection; no redirect or cache.
- WebKit: actual OAuth code and MCP call, download in empty browser context, no cookie, exact bytes, fixed attachment name; deletion invalidates link; diagnostic logs exclude raw link and token. Existing consent/settings/portal forms and authenticated download regression retained.
- Existing five CI workflows. No paid Modal invocation. Do not mark COMPLETE until actual CI passes for implementation SHA.
- Separate owner-authorized live acceptance: ensure proxy/CDN/APM do not log URL-query, then existing model download via ChatGPT embedded browser with no login and byte/hash check; check expiry. Future PDF test uses already stored actual artifact after explicitly approved DEV-012C job. No claim that ChatGPT stores the PDF as a native chat attachment.
