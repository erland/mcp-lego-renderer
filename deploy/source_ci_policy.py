#!/usr/bin/env python3
"""PR-only optimization; never a release authorization or substitute for source upload."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess

# Full bundle verified in PR #4, run 47157109895 (also run 47077814333).
VERIFIED_INVENTORY = "2769eeb5a47569b05addb0f2933c5e43b2a78e79abaa0181539dab3f51fb4f34"
SAFE_EXACT = {"compose.yaml", "README.md", ".system-builder/work-status.yaml"}
SAFE_PATH = re.compile(r"(?:docs/[^/]+\.md|service/src/(?:[^/]+/)*[^/]+\.ts|renderer/[^/]+\.py)")
SHA = re.compile(r"[0-9a-f]{40}")


def decision(event, paths, inventory):
    if event != "pull_request":
        return True, "manual_or_non_pr"
    if not paths:
        return True, "empty_or_unverified_diff"
    if any(p not in SAFE_EXACT and not SAFE_PATH.fullmatch(p) for p in paths):
        return True, "source_relevant_or_unknown_path"
    if inventory != VERIFIED_INVENTORY:
        return True, "unverified_source_inventory"
    return False, "safe_paths_and_previously_verified_inventory"


def changed_paths(base, cwd=None):
    if not SHA.fullmatch(base or ""):
        raise ValueError("Missing or invalid PR base")
    parent = subprocess.check_output(
        ["git", "rev-parse", "HEAD^1"], cwd=cwd, text=True
    ).strip()
    if parent != base:
        raise ValueError("PR checkout is not based on event base")
    raw = subprocess.check_output(
        ["git", "diff", "--name-only", "-z", "--no-renames", base, "HEAD", "--"],
        cwd=cwd,
    )
    return [p.decode("utf-8") for p in raw.split(b"\0") if p]


def main():
    event = os.environ.get("SOURCE_EVENT", "")
    base = os.environ.get("SOURCE_PR_BASE", "")
    paths, inventory = None, None
    try:
        if event == "pull_request":
            paths = changed_paths(base)
        inventory = hashlib.sha256(Path(
            "worker/output/deployment/distribution/source-versions.tsv"
        ).read_bytes()).hexdigest()
    except (OSError, ValueError, subprocess.SubprocessError) as e:
        # Never turn inability to inspect a diff or inventory into a skip.
        print("Source policy inspection unavailable:", type(e).__name__)
        paths, inventory = None, None
    collect, reason = decision(event, paths, inventory)
    report = {
        "decision": "COLLECT_FULL" if collect else "SKIP_REPEAT_DOWNLOAD",
        "reason": reason, "event": event, "prBase": base,
        "checkout": subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip(),
        "changedPathCount": len(paths) if paths is not None else None,
        "inventorySha256": inventory, "verifiedInventorySha256": VERIFIED_INVENTORY,
    }
    out = Path("worker/output/deployment/source-ci-policy.json")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report))
    with open(os.environ["GITHUB_OUTPUT"], "a") as f:
        f.write("collect=" + str(collect).lower() + "\n")


if __name__ == "__main__":
    main()
