# DEV-012C-REPAIR-06 — Sandbox entrypoint correction

## Verified cause
Live job 675b2dbf-14d0-4ed1-8aae-1393dd838d87 on 2026-12-06:
- sandbox_init succeeded; local model verified readable (137 bytes).
- sandbox poll before upload: running; remote exec and SDK copy: NotFoundError.
- sandbox poll after failure: terminated, exit code 2.
- Operator supplied Modal dashboard log at 20:00:31.699 local time:
  `cli.py: error: argument command: invalid choice: '/bin/sleep'`.

The published worker Dockerfile specifies ENTRYPOINT ["python3","-m","renderer.worker"]. Modal's sandbox command supplies CMD arguments to the inherited ENTRYPOINT. Thus the renderer receives /bin/sleep 480 instead of running the keepalive process. The CLI rejects the command and exits 2, ending the sandbox. This explains the observed transfer failure, not a defect in the file-copy protocol.

## Minimal correction
Use a shared sandbox_image(sdk, ref) factory in the production Python controller and opt-in transfer smoke. Keep digest validation and add_python="3.11"; explicitly call .entrypoint([]) on the derived Modal Image. SDK 1.4.1 implementation generates ENTRYPOINT []: https://github.com/modal-labs/modal-client/blob/py/v1.4.1/py/modal/image.py#L1711-L1722.

Preserve the published worker Dockerfile, worker CLI, SDK version, gVisor, block_network, resource limits, UID/GID, model integrity checks, diagnostics and cleanup. No dependencies, release baseline or database changes.

## Regression
- Offline FakeSDK starts with inherited renderer ENTRYPOINT; requires empty entrypoint before sandbox creation. Verifies digest-pinned image, retained Python runtime and security settings.
- Real local Docker regression in DEV-004 demonstrates that the unchanged worker image with CMD /bin/sleep 480 exits 2 and reports invalid choice. Existing offline dispatcher integration uses an explicitly cleared entrypoint and /bin/sleep 480 as CMD, then exercises the complete render and artifact pipeline.
- The explicit paid opt-in smoke uses the same factory; not run in CI.

Offline tests do not reproduce the Modal service itself. Live acceptance requires a separately authorized deployment and job; verify sandbox remains running, model hash matches, render completes, PNG and artifact metadata match, cleanup succeeds. No release, deploy, merge or billable Modal operation performed by this change.
