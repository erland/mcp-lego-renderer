#!/usr/bin/env python3
"""Read-only scan of one published release, using its immutable image digests."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess as sp
import tempfile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "worker/output/deployment/security"
REPO = "erland/mcp-lego-renderer"
PREFIX = "ghcr.io/" + REPO
TAG = re.compile(r"v[0-9]+\.[0-9]+\.[0-9]+(?:-rc\.[0-9]+)?\Z")
SHA = re.compile(r"[0-9a-f]{40}\Z")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}\Z")
LOCAL = {"api": "lego-api:dev011", "dispatcher": "lego-dispatch:dev011",
         "renderer": "lego-worker:dev004"}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def capture(*args, timeout=120):
    return sp.check_output(args, cwd=ROOT, timeout=timeout)


def run(*args, timeout=600):
    sp.run(args, cwd=ROOT, check=True, timeout=timeout)


def release_tag(info, requested):
    tag = info.get("tagName")
    require(isinstance(tag, str) and TAG.fullmatch(tag), "Invalid release tag")
    require(info.get("isDraft") is False and info.get("publishedAt"),
            "Published release required")
    if requested:
        require(tag == requested, "Release tag mismatch")
    else:
        require(info.get("isPrerelease") is False and "-rc." not in tag,
                "Default scan requires latest stable release")
    return tag


def references(manifest, tag, revision):
    require(isinstance(revision, str) and SHA.fullmatch(revision), "Invalid revision")
    require(manifest.get("version") == tag and manifest.get("revision") == revision,
            "Release manifest tag/revision mismatch")
    require(manifest.get("platform") == "linux/amd64"
            and manifest.get("releaseScope") == "public-images",
            "Unexpected release manifest scope/platform")
    images = manifest.get("images", {})
    require(set(images) == set(LOCAL), "Expected all three release images")
    refs = {}
    for role, local in LOCAL.items():
        base = PREFIX + "-" + role
        record = images[role]
        digest = record.get("digest")
        require(record.get("tag") == base + ":" + tag and
                isinstance(digest, str) and digest.startswith(base + "@") and
                DIGEST.fullmatch(digest[len(base)+1:]), "Unexpected image reference: " + role)
        refs[role] = {"tag": record["tag"], "digest": digest, "local": local}
    return refs


def inspect_pulled(info, digest):
    require(info.get("Os") == "linux" and info.get("Architecture") == "amd64",
            "Unexpected pulled image platform")
    image_id = info.get("Id")
    require(isinstance(image_id, str) and DIGEST.fullmatch(image_id)
            and digest in (info.get("RepoDigests") or []),
            "Pulled image identity mismatch")
    return image_id


def validate_scan(summary, refs):
    images = summary.get("images", {})
    require(set(images) == {r["local"].replace(":", "-") for r in refs.values()},
            "Incomplete security scan")
    count = 0
    for role, r in refs.items():
        scan = images[r["local"].replace(":", "-")]
        require(scan.get("imageId") == r["imageId"], "Scanned image mismatch: " + role)
        findings = scan.get("highCritical")
        require(isinstance(findings, list), "Missing security findings")
        count += len(findings)
    npm = summary.get("npmAuditCounts", {})
    for key in ("high", "critical"):
        require(type(npm.get(key)) is int and npm[key] >= 0, "Invalid npm audit")
        count += npm[key]
    require(type(summary.get("highCriticalTotal")) is int
            and summary["highCriticalTotal"] == count, "Security total mismatch")
    require(summary.get("status") == ("REVIEW_REQUIRED" if count else
            "NO_HIGH_CRITICAL_REPORTED"), "Invalid security status")
    return count


def scan_published(requested=""):
    require(not requested or TAG.fullmatch(requested), "Invalid requested release tag")
    info = json.loads(capture("gh", "release", "view", *([requested] if requested else []),
                             "--repo", REPO,
                             "--json", "tagName,isDraft,isPrerelease,publishedAt"))
    tag = release_tag(info, requested)
    OUT.mkdir(parents=True, exist_ok=True)
    require(not (OUT / "scan-summary.json").exists(), "Stale scan evidence")
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        run("gh", "release", "download", tag, "--repo", REPO,
            "--pattern", "release-manifest.json", "--dir", str(work), timeout=120)
        raw = (work / "release-manifest.json").read_bytes()
        require(0 < len(raw) <= 65536, "Invalid manifest size")
        manifest = json.loads(raw)
        # Read only the tag's two npm metadata files, never execute its code.
        run("git", "fetch", "--depth=1", "--no-tags", "origin", "refs/tags/" + tag,
            timeout=120)
        revision = capture("git", "rev-parse", "FETCH_HEAD^{commit}").decode().strip()
        refs = references(manifest, tag, revision)
        for name in ("package.json", "package-lock.json"):
            (work / name).write_bytes(capture("git", "show", revision + ":service/" + name))
        for r in refs.values():
            run("docker", "pull", "--platform", "linux/amd64", r["digest"])
            inspected = json.loads(capture("docker", "image", "inspect", r["digest"]))
            require(isinstance(inspected, list) and len(inspected) == 1, "Invalid image inspection")
            r["imageId"] = inspect_pulled(inspected[0], r["digest"])
            run("docker", "tag", r["digest"], r["local"], timeout=60)
        target = {"version": tag, "revision": revision, "images": refs,
                  "releaseManifestSha256": hashlib.sha256(raw).hexdigest(),
                  "npmLockSha256": hashlib.sha256((work / "package-lock.json").read_bytes()).hexdigest()}
        (OUT / "published-target.json").write_text(json.dumps(target, indent=2) + "\n")
        (OUT / "release-manifest.json").write_bytes(raw)
        # Same scanner as the final release candidate; no image build or push.
        run("bash", "deploy/scan-images.sh", str(work), timeout=2400)
        summary = json.loads((OUT / "scan-summary.json").read_text())
        count = validate_scan(summary, refs)
    print("PUBLISHED_SECURITY " + json.dumps({"version": tag, "revision": revision,
          "status": summary["status"], "highCriticalTotal": count}), flush=True)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as out:
            out.write("## Published release security\n\n"
                      + f"Version: `{tag}` · Revision: `{revision}`\n\n"
                      + f"**{summary['status']}** — {count} HIGH/CRITICAL findings "
                        "(image/package occurrences plus npm audit, not unique CVEs).\n\n"
                      + "| Image | HIGH | CRITICAL |\n|---|---:|---:|\n")
            for role, r in refs.items():
                counts = summary["images"][r["local"].replace(":", "-")]["counts"]
                out.write(f"| {role} | {counts.get('HIGH',0)} | {counts.get('CRITICAL',0)} |\n")
            out.write(f"\nnpm audit: {summary['npmAuditCounts']['high']} HIGH, "
                      f"{summary['npmAuditCounts']['critical']} CRITICAL. "
                      "Full reports and exact digests are retained as workflow evidence.\n")
    return count


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tag", default=os.environ.get("SECURITY_RELEASE_TAG", ""))
    parser.add_argument("--report-only", action="store_true",
                        help="Acceptance test: findings reported, scanner errors still fail")
    args = parser.parse_args()
    count = scan_published(args.tag)
    if count and not args.report_only:
        raise SystemExit("Published release contains HIGH/CRITICAL findings; review required")


if __name__ == "__main__":
    main()
