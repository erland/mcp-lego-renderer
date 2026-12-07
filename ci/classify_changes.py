#!/usr/bin/env python3
"""IMP-002A: advisory classification only; never authorizes skipped checks."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys

# Explicit, reviewed paths only. No globs, extension-based trust or implicit
# exemptions for status, evidence, licenses, release docs, or test fixtures.
DOC_CANDIDATES = frozenset({"README.md"})
SHA = re.compile(r"[0-9a-f]{40}\Z")
MAX_EVENT = 2 * 1024 * 1024
MAX_DIFF = 2 * 1024 * 1024
MAX_CHANGES = 1000


def git(root, *args):
    return subprocess.check_output(
        ["git", "-C", str(root), *args], stderr=subprocess.DEVNULL,
        timeout=20,
    )


def decision(profile, reason, **evidence):
    # The effective profile is an invariant, not a workflow input/output.
    return {"schemaVersion": 1, "mode": "observe", "candidate": profile,
            "effectiveProfile": "FULL", "reason": reason, **evidence}


def classify(root, event_name, event, checkout, github_ref):
    if event_name != "pull_request":
        return decision("FULL", "non_pr_event")
    try:
        if not isinstance(event, dict):
            raise ValueError("invalid event")
        pr = event["pull_request"]
        number = event["number"]
        base, head = pr["base"]["sha"], pr["head"]["sha"]
        if (type(number) is not int or number < 1
                or github_ref != f"refs/pull/{number}/merge"
                or pr["base"]["ref"] != "main"
                or not all(isinstance(s, str) and SHA.fullmatch(s)
                           for s in (base, head, checkout))):
            return decision("FULL", "untrusted_revision_context")
        if git(root, "rev-parse", "HEAD").decode("ascii").strip() != checkout:
            return decision("FULL", "checkout_mismatch")
        # Require the actual synthetic merge's two parents, in exact order.
        # HEAD~1 or a name-only diff alone cannot establish that relationship.
        parents = git(root, "show", "-s", "--format=%P", checkout).decode("ascii").split()
        if parents != [base, head]:
            return decision("FULL", "merge_parent_mismatch")
        # Compare the tested merge tree to its exact base. Do not infer safety
        # from a latest-commit diff, label, title, PR author or commit message.
        raw = git(root, "diff", "--raw", "--no-abbrev", "-z", "--no-renames",
                  "--no-ext-diff", "--no-textconv", "--ignore-submodules=none",
                  base, checkout, "--")
        evidence = {"base": base, "head": head, "checkout": checkout}
        if not raw:
            return decision("FULL", "empty_diff", changedCount=0, **evidence)
        if len(raw) > MAX_DIFF or not raw.endswith(b"\0"):
            return decision("FULL", "unsupported_diff", **evidence)
        fields = raw[:-1].split(b"\0")
        if len(fields) % 2 or len(fields) // 2 > MAX_CHANGES:
            return decision("FULL", "unsupported_diff", **evidence)
        evidence["changedCount"] = len(fields) // 2
        seen = set()
        for header, path in zip(fields[::2], fields[1::2]):
            match = re.fullmatch(
                rb":([0-7]{6}) ([0-7]{6}) ([0-9a-f]{40}) ([0-9a-f]{40}) ([A-Z])",
                header,
            )
            if not match:
                return decision("FULL", "unsupported_diff", **evidence)
            old_mode, new_mode, old_id, new_id, status = match.groups()
            name = path.decode("utf-8", errors="strict")
            if name in seen:
                return decision("FULL", "unsupported_diff", **evidence)
            seen.add(name)
            if (status != b"M" or old_mode != b"100644" or new_mode != b"100644"
                    or old_id == new_id or b"0"*40 in (old_id, new_id)):
                return decision("FULL", "structural_or_mode_change", **evidence)
            if name not in DOC_CANDIDATES:
                return decision("FULL", "path_not_allowlisted", **evidence)
        return decision("FAST_CANDIDATE", "reviewed_document_only", **evidence)
    except (OSError, ValueError, TypeError, KeyError, AttributeError,
            subprocess.SubprocessError, UnicodeError):
        return decision("FULL", "classification_uncertain")


def observe(root, env):
    event_name = env.get("GITHUB_EVENT_NAME", "")
    if event_name != "pull_request":
        return decision("FULL", "non_pr_event")
    try:
        with Path(env["GITHUB_EVENT_PATH"]).open("rb") as stream:
            raw = stream.read(MAX_EVENT + 1)
        if len(raw) > MAX_EVENT:
            raise ValueError("event too large")
        event = json.loads(raw)
    except (OSError, ValueError, KeyError, UnicodeError):
        return decision("FULL", "event_unavailable")
    return classify(root, event_name, event, env.get("GITHUB_SHA", ""),
                    env.get("GITHUB_REF", ""))


if __name__ == "__main__":
    # Only controlled metadata/reason codes; no event contents, arbitrary
    # filenames, commit messages, credentials, or Git stderr in the report.
    print("CI_CLASSIFICATION " + json.dumps(
        observe(Path.cwd(), os.environ), sort_keys=True, ensure_ascii=True))
