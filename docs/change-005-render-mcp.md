# CHANGE-005 – Render without separate cost confirmation; visual MCP feedback

Owner request 2026-12-17. Base: main b75f99e5a8bbf4690c573063dabc6aabe0dd5d37.

## Decision
- Remove confirmCost for render, step and A4 instructions from MCP and lifecycle; remove the portal cost checkbox. Keep a cost notice. Requested work (including visual inspection) can proceed without a separate dialogue.
- Keep owner OAuth and scopes, active/daily/storage limits, default-disabled admission/dispatch, personal verified Modal connection, app and account/release binding, idempotency, no automatic retry, cancellation/recovery, and confirmations for destructive actions.
- The existing lego_get_render_image already returns a native MCP image block in the same pattern as Blender Workspace DEV-047. Extend it to accept the completed jobId directly instead of requiring a separate artifact lookup. Existing artifactId remains supported.
- Original verified PNG only (max 1024×1024, 4 MiB); no image downsampling, new worker, external downloads or extra Modal runs. Choose <=1024 in queue_render for inline analysis. Larger images remain accessible through private download.

Reference: erland/blender-workspace at 35266454940841395a0ae8400d278b3bc666fb83, docs/dev-047-mcp-render-image.md and service/src/mcp/project-tools.ts. No code transferred. No new dependencies or database migrations.

## Verification
- Locked npm ci and TypeScript build PASS locally (Node 24.24.0, unlike CI's required Node 22).
- New local MCP HTTP test PASS, using synthetic owner/job/storage metadata and valid PNG bytes: advertised schema, two queue calls without confirmation flag, write scope failure, byte-exact image for both selectors, wrong owner, missing/both selectors, pending job and oversized image metadata. No extra queue call or byte read on rejected requests.
- Existing real PostgreSQL and offline Docker dispatch regression extended for no-confirmation queue, exact real PNG transport by both selectors, version/job provenance, foreign and pending jobs, and portal POST without confirmation. Full service/production CI pending; local PostgreSQL/Docker unavailable.
- Existing deployed MCP list_artifacts attempt failed with internal error; live ChatGPT interpretation of a PNG is not verified. Retry after deployment on an existing render, ideally describe actual model geometry from image content. Refresh connector schema if cached.
- No live Modal compute, release or deploy performed. Separate live development acceptance remains required.
