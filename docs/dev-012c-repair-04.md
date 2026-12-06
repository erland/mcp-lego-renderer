# DEV-012C-REPAIR-04 — Modal Python SDK transport

## Evidence and decision

Two independently observed live jobs failed in model_write (last: adab768d-6cab-4ea4-9d3f-52db5fb8d61c, 149 ms; cleanup succeeded). PR #16 replaced JS filesystem calls with custom binary exec streams, but the live failure remained. The underlying SDK/provider exception is not known. Agent Workspace uses JS 0.10.1 filesystem methods; Blender Workspace's job worker uses Python Modal 1.4.1 with copy_from_local and copy_to_local. Reuse the latter pattern, not a shared service. Python 1.4.1 also uses a provider filesystem helper internally: success is a hypothesis, not a demonstrated fix.

## Change

- The dispatcher retains existing TypeScript claims, account revision/heartbeat, owner-bound storage, release digest, quotas, plan/manifest checks, artifact publication, and no-replay recovery.
- A per-job private Python process owns the Modal handle. It receives finite JSON control operations; model/outputs are staged in a private local temporary directory and copied with the Python SDK. No model bytes in control messages, arguments, or environment. Only personal Modal tokens are provided to the child, never database/OAuth secrets or a global Modal profile.
- Fixed SDK version 1.4.1, matching Blender Workspace. For that exact version, Sandbox.create has no public runtime argument; MODAL_FUNCTION_RUNTIME=gvisor is read by the SDK config and forwarded in its create request. Confirm actual runtime during live acceptance. CPU/memory hard limits, network block, no secrets/volumes/OIDC, 480-second sandbox timeout retained.
- Python registry import uses add_python="3.11" as Blender Workspace does. The original digest-pinned renderer image is the base; worker commands deliberately use /usr/bin/python3 (Ubuntu dependencies), not the injected runtime. No renderer-engine/worker changes.
- Termination is acknowledged only after terminate(wait=True); missing ack or ambiguous create remains NEEDS_RECOVERY. Python SIGTERM attempts cleanup; no automatic retry of job. Node's existing cleanup deadline may quarantine a job before a late acknowledgment. The child has a separate bounded kill fallback.
- The API's read-only JS SDK app/account verification remains unchanged. The obsolete binary worker helpers are no longer called by the production dispatcher; retained only to avoid unnecessary worker changes.

## Verification

Offline: Python SDK double tests (success, binary copy, errors, cleanup and allowlist); existing PostgreSQL/controller mock tests and real Docker render/MCP tests. These do not prove the actual provider transfer works. CI also builds the dispatcher SDK and runs pip check.

Live test (NOT authorized/run by this PR): use a disposable virtualenv with modal==1.4.1; inject the personal Modal tokens securely in the environment. From repository root, run:

```sh
python3 -m venv /tmp/lego-modal-smoke-venv
/tmp/lego-modal-smoke-venv/bin/pip install 'modal==1.4.1'
/tmp/lego-modal-smoke-venv/bin/python service/modal_transfer_smoke.py \
  --image 'ghcr.io/erland/mcp-lego-renderer-worker@sha256:<exact-published-renderer-digest>' \
  --app lego-renderer --confirm-cost
```

Use the actual renderer reference from release metadata, not the example placeholder. This starts one sandbox, initializes the production paths, writes a small MPD, verifies bytes/SHA-256 inside the sandbox, copies it back and compares exact bytes, terminates. No LDView or MCP render job. Require PASS and cleanupConfirmed=true before the normal MCP acceptance. If transfer fails, capture the safe phase/reason; do not loop paid attempts.

## Release gate — CI evidence reviewed

Initial CI run 47671742364 passed real offline render, MCP, PostgreSQL, Compose, dispatcher image build, security scan and notice collection, but failed the final source gate as designed: the old JS-only baseline no longer matched. The actual CI artifact was reviewed (see deploy/python-source-review.md). The 36 PyPI packages are pinned to exactly observed versions; Ubuntu seeds pip 24.0. The Python installed inventory and canonical notice fingerprints are now checked against reviewed evidence, and missing types-certifi license is retained from its exact upstream commit. CI also captures the pip install report with wheel hashes. Wheel download hashes are not yet enforced; verify the new build and exact package/notice inventory. The release gate is still fail-closed on unreviewed changes and security findings. Live Modal transport and effective runtime remain unverified. No release, deployment or paid test performed.
