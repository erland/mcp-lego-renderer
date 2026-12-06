# DEV-012C-REPAIR-05 — Modal filesystem diagnostics

## Observed failure
Live job 3918805e-3b07-46f3-8c9f-ed9982116865: sandbox_create succeeded (29334 ms), sandbox_init succeeded (4543 ms), upload failed (634 ms), reason not_found, cleanup succeeded (369 ms). The new Python transport is active. No actual provider exception type was retained. No rendering took place.

In [Modal SDK 1.4.1 sandbox_fs.py](https://github.com/modal-labs/modal-client/blob/py/v1.4.1/py/modal/sandbox_fs.py) copy_from_local opens the local file then executes /__modal/.bin/modal-sandbox-fs-tools. [sandbox_fs_utils.py](https://github.com/modal-labs/modal-client/blob/py/v1.4.1/py/modal/_utils/sandbox_fs_utils.py) maps NotFoundError, ServiceError and ConnectionError to NotFoundError, suppressing the original context in display. A local FileNotFoundError can also produce our old reason not_found. Neither a missing helper nor a stopped sandbox has been proven.

## Reference comparison
Blender Workspace uses the same pinned SDK, add_python=3.11 and block_network=True. Its runner uses /workspace and writes under /workspace/out; LEGO uses /app and /tmp/lego-job/in, explicitly sets MODAL_FUNCTION_RUNTIME=gvisor, hard CPU/memory limits, private directory modes and privilege drop. Blender does not explicitly configure gVisor in its runner (actual provider default unverified). Do not remove isolation, change ownership or switch SDK based on this evidence.

## New evidence in existing job, no extra sandbox
- local_source: open actual private staged file with O_NOFOLLOW, validate regular file and size, check readability; report only size and effective UID/GID.
- sandbox_poll: before copy and after a failed SDK copy, report running or terminal exit code. Poll failure is a separate probe_error.
- remote_probe: fixed /usr/bin/python3 command, timeout 10s; check effective UID/GID, target directory/symlink, access and pre-existing model file, helper presence/regular/executable flags, one-byte temporary file write and deletion. Does not execute provider helper or expose directory listing. This is diagnostic only; does not prove that the SDK helper runs as the same UID.
- upload_error: local_source vs sdk_copy, allowlisted exact exception classes including suppressed context/cause (up to four). No raw messages, paths, stdout, tokens or model bytes. Node validates and strips unknown fields again and adds jobId. Probe errors do not replace the original transfer error.
- Existing lego_modal_operation now includes jobId and allowlisted exception classes. Public safeError, no retry, quotas, sandbox cleanup and integrity checks unchanged.

No new dependencies, worker image source files, DB changes or release-gate changes. The fixed probe runs within the existing sandbox and job deadline. A probe cannot prove provider runtime or help if the sandbox has already exited; a timeout may consume part of that existing deadline. No automatic fallback or permission relaxation. Existing opt-in smoke uses the same upload diagnostic helper. Offline tests cover local missing file, translated exception context, running vs terminated, failure isolation and log sanitization. Actual Modal acceptance still requires separately authorized compute.

After deployment, inspect lego_modal_diagnostic records for the job ID before choosing a repair: missing local file -> staging; missing helper -> provider/image/runtime; target write false -> UID/path; terminated -> sandbox lifecycle; running with working probes and NotFoundError/ServiceError/ConnectionError -> investigate provider exec/control plane. These are diagnostic branches, not verified causes.
