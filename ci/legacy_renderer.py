#!/usr/bin/env python3
"""IMP-002C: only the historical renderer comparison may be omitted."""
import json
import os
from pathlib import Path
import re
import subprocess

REPO = "erland/mcp-lego-renderer"
REPO_ID = 1478863774
# Exact existing regular files, never a directory, glob or extension rule.
# Health probe is service-only; actual service/build tests still run.
# Published-image scans and final release scans are separate (IMP-003C).
ALLOW = frozenset({"README.md", "service/src/ops/health.ts"})
SHA = re.compile(r"[0-9a-f]{40}\Z")
LIMIT = 512 * 1024


def git(root, *args):
    return subprocess.check_output(["git", "-C", str(root), *args],
                                   stderr=subprocess.DEVNULL, timeout=10)


def classify(root, event_name, event, checkout, github_ref, source_revision=""):
    if event_name != "pull_request" or source_revision:
        return False, "non_pr_or_explicit_revision"
    try:
        p = event["pull_request"]
        number, base, head = event["number"], p["base"]["sha"], p["head"]["sha"]
        if (type(number) is not int or number < 1
                or event["repository"]["id"] != REPO_ID
                or p["base"]["repo"]["id"] != REPO_ID
                or p["head"]["repo"]["id"] != REPO_ID
                or p["base"]["ref"] != "main"
                or github_ref != f"refs/pull/{number}/merge"
                or not all(isinstance(s, str) and SHA.fullmatch(s)
                           for s in (base, head, checkout))):
            return False, "untrusted_context"
        if git(root, "rev-parse", "HEAD").decode("ascii").strip() != checkout:
            return False, "checkout_mismatch"
        parents = git(root, "show", "-s", "--format=%P", checkout).decode("ascii").split()
        if parents != [base, head]:
            return False, "merge_parent_mismatch"
        if git(root, "rev-parse", head+"^{tree}") != git(root, "rev-parse", checkout+"^{tree}"):
            return False, "merge_tree_differs"
        raw = git(root, "diff", "--raw", "--no-abbrev", "-z", "--no-renames",
                  "--no-ext-diff", "--no-textconv", "--ignore-submodules=none",
                  base, checkout, "--")
        if not raw or len(raw) > LIMIT or not raw.endswith(b"\0"):
            return False, "empty_or_unsupported_diff"
        fields = raw[:-1].split(b"\0")
        if len(fields) % 2 or len(fields) > 2 * len(ALLOW):
            return False, "unknown_or_unsupported_change"
        seen = set()
        for header, path in zip(fields[::2], fields[1::2]):
            m = re.fullmatch(rb":100644 100644 ([0-9a-f]{40}) ([0-9a-f]{40}) M", header)
            if not m or m[1] == m[2] or b"0"*40 in m.groups():
                return False, "structural_or_mode_change"
            name = path.decode("utf-8", errors="strict")
            if name in seen or name not in ALLOW:
                return False, "path_not_allowlisted"
            seen.add(name)
        return True, "reviewed_renderer_independent_change"
    except (OSError, ValueError, TypeError, KeyError, AttributeError,
            subprocess.SubprocessError, UnicodeError):
        return False, "classification_uncertain"


def main():
    skip, reason = False, "event_unavailable"
    try:
        with Path(os.environ["GITHUB_EVENT_PATH"]).open("rb") as stream:
            raw = stream.read(LIMIT+1)
        if len(raw) <= LIMIT and os.environ.get("GITHUB_REPOSITORY") == REPO:
            skip, reason = classify(Path.cwd(), os.environ.get("GITHUB_EVENT_NAME"),
                                    json.loads(raw), os.environ.get("GITHUB_SHA"),
                                    os.environ.get("GITHUB_REF"),
                                    os.environ.get("LEGACY_SOURCE_REVISION", ""))
    except (OSError, ValueError, KeyError, UnicodeError):
        pass
    print("CI_LEGACY_RENDERER " + json.dumps({
        "profile": "TARGETED" if skip else "FULL", "reason": reason,
        "skipHistoricalComparison": skip}, sort_keys=True))
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        output.write("skip=" + ("true" if skip else "false") + "\n")


if __name__ == "__main__":
    main()
