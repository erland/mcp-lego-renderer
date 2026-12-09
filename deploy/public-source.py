#!/usr/bin/env python3
"""Publish source REFERENCES and license evidence, never third-party source archives.
Current dependency evidence and documented source access are local inputs.
No past release is contacted. Changed dependencies require reviewed access.
"""
import csv
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess as sp
import sys
import tarfile
import tempfile
from urllib.parse import quote

NAMES = ("lego-api-dev011", "lego-dispatch-dev011", "lego-worker-dev004")
LDVIEW_SHA = "f5527d42fdf56e64a66853c6f36c50139241728bb2c3255f880d8e8b9660d7ad"
LDRAW_SHA = "5aa29ab0e89f8956922eb3ccee8bdc98b99c1b51f2766ca3419315b9ad210241"
LDVIEW_REV = "1e390e405e0dd9cc252c4e448ccfdd4fc22291ea"
NODE_VERSION = "v22.23.1"
SNAPSHOT = "20261209T000000Z"
# The pinned Ubuntu base image may retain a source version superseded in the
# dependency snapshot. Ubuntu USN-8737-2 identifies this exact glibc version
# published 2026-09-10. Reference its signed historical Sources index, not newer code.
HISTORICAL_SOURCES = {("glibc", "2.39-0ubuntu8.9"): "20260911T000000Z"}
HEX = re.compile(r"[a-f0-9]{64}")
GAPS = {
    "node_modules/@cbor-extract/cbor-extract-linux-x64": "2.2.3",
    "node_modules/abstract-logging": "2.0.1",
    "node_modules/modal": "0.11.2",
    "node_modules/pg/node_modules/pg-types": "2.2.0",
    "node_modules/pgpass": "1.0.6",
}
UNMATCHED = {
    "srv/lego/node_modules/ajv/node_modules/fast-uri/benchmark/package.json": "1.0.0",
    "srv/lego/node_modules/fast-uri/benchmark/package.json": "1.0.0",
    "srv/lego/node_modules/@fastify/deepmerge/benchmark/package.json": "1.0.0",
    "srv/lego/node_modules/secure-json-parse/benchmarks/package.json": "1.0.0",
    "srv/lego/node_modules/pino/test/fixtures/transport/package.json": "0.0.1",
}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def sha(path):
    with Path(path).open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def read(path):
    return json.loads(Path(path).read_text())


def run(*args, **kw):
    return sp.run(args, check=True, **kw)


def output(*args):
    return sp.check_output(args, text=True).strip()


def pairs_from_inventory(path):
    with Path(path).open() as f:
        rows = list(csv.DictReader(f, delimiter="\t"))
    pairs = {(r["source"], r["version"]) for r in rows}
    require(rows and len(rows) == len(pairs), "Empty or duplicate source inventory")
    for package, version in pairs:
        require(re.fullmatch(r"[a-z0-9][a-z0-9+.-]*", package)
                and re.fullmatch(r"[0-9][A-Za-z0-9.+:~\-]*", version),
                "Unsafe package/version")
    require(("ldview", "4.7") in pairs, "Unexpected LDView source version")
    return pairs


def check_notices(root, dist, scan):
    report = read(dist / "distribution-report.json")
    revision = output("git", "-C", str(root), "rev-parse", "HEAD")
    require(report["revision"] == revision, "Distribution revision mismatch")
    require(set(report["images"]) == set(NAMES) == set(scan["images"]), "Image inventory mismatch")
    require(scan["status"] == "NO_HIGH_CRITICAL_REPORTED" and scan["highCriticalTotal"] == 0,
            "Security review blocks public source preparation")
    for name in NAMES:
        r = report["images"][name]
        require(r["imageId"] == scan["images"][name]["imageId"], "Distribution image mismatch")
        for suffix, key in [(".coverage.json", "coverageSha256"), (".notices.tar.gz", "noticeSha256"),
                            (".sources.tsv", "sourceInventorySha256")]:
            require(sha(dist / (name + suffix)) == r[key], "Distribution evidence checksum mismatch")
        c = read(dist / (name + ".coverage.json"))
        require(not c["osMissingCopyrightPaths"], "OS copyright notice missing")
        gaps = {p["path"]: p["version"] for p in c["npmPackages"] if p["needsManualNoticeReview"]}
        unmatched = {p["path"]: p["version"] for p in c["npmUnmatchedScanEntries"]}
        require(all(GAPS.get(k) == v for k,v in gaps.items()) and
                all(UNMATCHED.get(k) == v for k,v in unmatched.items()), "New npm notice review required")
        if name != NAMES[2]:
            require(gaps == GAPS and unmatched == UNMATCHED, "Reviewed npm baseline changed")
            with tarfile.open(dist / (name + ".notices.tar.gz"), "r:gz") as t:
                for p in c["npmPackages"]:
                    if p["path"] in ("node_modules/pg/node_modules/pg-types","node_modules/pgpass"):
                        texts = b"".join(t.extractfile(n).read() for n in p["readmeCandidates"])
                        require(b"Permission is hereby granted" in texts and b"Copyright" in texts,
                                "MIT README attribution missing")
    return report


BASELINE_PATH = Path(__file__).with_name("source-access-baseline.json")
PUBLIC_REPO = "erland/mcp-lego-renderer"
PUBLIC_URL = "https://github.com/" + PUBLIC_REPO + "/releases/download/"
REFERENCE_STATUS = "CORRESPONDING_SOURCE_REFERENCED"
SOURCE_ACCESS_CONTRACT = 2
SMALL_ASSETS = ("THIRD-PARTY-SOURCES.md", "third-party-notices.tar.gz")


def baseline():
    return read(BASELINE_PATH)


def verify_asset_records(records, needed):
    for item in needed:
        a = records.get(item["name"], {})
        require(a.get("state") == "uploaded" and a.get("size") == item["size"]
                and a.get("digest") == "sha256:" + item["sha256"],
                "Missing or mismatched release source asset: " + item["name"])


def public_head(tag, name):
    # Check only the current release assets anonymously; never send GH_TOKEN.
    require(re.fullmatch(r"[A-Za-z0-9._-]+", name), "Unsafe asset name")
    run("curl", "--fail", "--silent", "--show-error", "--head", "--location",
        "--proto", "=https", "--proto-redir", "=https", "--retry", "3",
        "--connect-timeout", "20", "--max-time", "90", "--output", os.devnull,
        PUBLIC_URL + tag + "/" + name)


def current_evidence(root):
    out = root / "worker/output/deployment"
    dist = out / "distribution"
    scan = read(out / "security/scan-summary.json")
    report = check_notices(root, dist, scan)
    pairs = pairs_from_inventory(dist / "source-versions.tsv")
    union = set()
    for name in NAMES:
        for line in (dist / (name + ".sources.tsv")).read_text().splitlines():
            _, _, pkg, version = line.split("\t")
            union.add((pkg, version))
    require(union == pairs and report["sourceVersionPairs"] == len(pairs), "Incomplete installed source inventory")
    return out, dist, scan, report, pairs


def verify_access(root, b):
    """Check local documented source-access evidence; no old release or upstream requests.
    Actual ongoing access and license compliance remain an owner review obligation."""
    require(b.get("accessMode") == "documented-source-access", "Unknown source access mode")
    require(b.get("reviewFile") == "deploy/source-access-review.md", "Unexpected source access record")
    review = root / b["reviewFile"]
    require(review.is_file() and not review.is_symlink() and len(review.read_text().strip()) >= 100,
            "Documented source-access record is missing")
    # Bind reviewed document to the same committed tree as the dependency fingerprints.
    require(output("git", "-C", str(root), "status", "--porcelain", "--", b["reviewFile"]) == "",
            "Source access record must be committed")
    require(output("git", "-C", str(root), "rev-parse", "HEAD:" + b["reviewFile"]) ==
            output("git", "-C", str(root), "hash-object", str(review)), "Source access record differs from revision")
    return sha(review)


def compatible(root, dist, report, b):
    # A new Python dependency set must have its exact installed inventory and
    # source/notice review committed. Never inherit approval from the JS-only baseline.
    python_inventory = dist / "dispatcher-python-packages.json"
    if "dispatcherPythonInventorySha256" in b or python_inventory.is_file():
        python_notices = dist / "dispatcher-python-notices.tsv"
        if not python_inventory.is_file() or not python_notices.is_file():
            return False
        for path, key in [(python_inventory, "dispatcherPythonInventorySha256"),
                          (python_notices, "dispatcherPythonNoticesSha256")]:
            digest = sha(path)
            if digest != b.get(key) or digest != report.get(key):
                return False
        if not (dist / "dispatcher-python-install-report.json").is_file():
            return False
    if sha(dist / "source-versions.tsv") != b["sourceInventorySha256"]:
        return False
    if {n: report["images"][n]["sourceInventorySha256"] for n in NAMES} != b["imageSourceInventories"]:
        return False
    required = {"worker/deps.Dockerfile", "worker/Dockerfile", "worker/Dockerfile.dockerignore",
                "worker/deps.Dockerfile.dockerignore", "service/Dockerfile", "service/Dockerfile.dockerignore",
                "service/package.json", "service/package-lock.json", "service/tsconfig.json",
                "deploy/build-renderer.sh", "deploy/build-services.sh", "deploy/collect-distribution.py",
                "deploy/notices", "poc/.dockerignore"}
    if "dispatcherPythonInventorySha256" in b:
        required.add("service/modal-requirements.txt")
    require(required.issubset(b["gitObjects"]), "Incomplete reviewed build/dependency baseline")
    for path, digest in b["gitObjects"].items():
        if output("git", "-C", str(root), "rev-parse", "HEAD:" + path) != digest:
            return False
        # The workflow has a clean checkout; check tracked paths against it as well.
        if output("git", "-C", str(root), "status", "--porcelain", "--", path):
            return False
    if sha(root / "poc/inputs/ldview-qt5_4.7-ubuntu-24.04.amd64.deb") != LDVIEW_SHA:
        return False
    if sha(root / "poc/inputs/complete.zip") != LDRAW_SHA:
        return False
    for image in ("lego-api:dev011", "lego-dispatch:dev011"):
        actual = output("docker", "run", "--rm", "--network", "none", "--entrypoint",
                        "sha256sum", image, "/usr/local/bin/node").split()[0]
        if actual != b["nodeBinarySha256"]:
            return False
    return True


def source_links(root, pairs, report, b):
    revision = report["revision"]
    lines = ["# Third-party sources and notices", "",
             "Image revision: " + revision,
             "The original distributors are the primary source references. "
             "No third-party source archive is generated by this release.", "",
             "## Source availability"]
    lines.append("[Documented source access and recipient obligations](https://github.com/" + PUBLIC_REPO +
                 "/blob/" + revision + "/deploy/source-access-review.md)")
    lines += ["", "## Original distributors",
              "- [LDView 4.7 exact source and packaging](https://github.com/tcobbs/ldview/tree/" + LDVIEW_REV + ")",
              "- [Node.js " + NODE_VERSION + " official distribution and signed checksums](https://nodejs.org/dist/" + NODE_VERSION + "/)",
              "- [LDraw library and license information](https://www.ldraw.org/docs-main/licenses/legal-info.html); original shipped archive SHA-256 " + LDRAW_SHA,
              "- [Exact build instructions and npm lock](https://github.com/" + PUBLIC_REPO + "/tree/" + revision + ")",
              "", "## Ubuntu source packages (exact source versions)",
              "| Source | Version | Signed snapshot |",
              "|---|---|---|"]
    for pkg, version in sorted(pairs - {("ldview", "4.7")}):
        snapshot = HISTORICAL_SOURCES.get((pkg, version), SNAPSHOT)
        lines.append("| [" + pkg + "](https://launchpad.net/ubuntu/+source/" + pkg + "/" +
                     quote(version, safe="") + ") | " + version + " | [ " + snapshot +
                     " ](https://snapshot.ubuntu.com/ubuntu/" + snapshot + "/) |")
    lines += ["", "## npm", "See the exact npm-package-lock.json and current installed package inventories/notices "
              "in third-party-notices.tar.gz; registry resolutions are recorded in the lock.",
              "Reviewed supplemental notices are retained in the applicable source-access material. "
              "The LDraw data is already shipped with its attribution in the images.", ""]
    if "dispatcherPythonInventorySha256" in b:
        lines += ["## Python dispatcher packages", "Exact upstream release references and installed notice review: ",
                  "[Python dependency review](https://github.com/" + PUBLIC_REPO + "/blob/" + revision + "/deploy/python-source-review.md).",
                  "The Python package inventory, installation report and notices are included in third-party-notices.tar.gz.", ""]
    return "\n".join(lines)


def prepare(root, dest):
    out, dist, scan, report, pairs = current_evidence(root)
    b = baseline()
    require(compatible(root, dist, report, b),
            "Third-party dependencies/build inputs changed: review source availability and update "
            "deploy/source-access-baseline.json; no source archive will be collected. See docs/private-pilot-release.md.")
    review_digest = verify_access(root, b)
    require(not dest.exists(), "Use a fresh source bundle directory")
    dest.mkdir(parents=True)
    (dest / SMALL_ASSETS[0]).write_text(source_links(root, pairs, report, b))
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp) / "notices"
        shutil.copytree(dist, folder)
        shutil.copytree(root / "deploy/notices", folder / "supplemental-notices")
        shutil.copy(root / "service/package-lock.json", folder / "npm-package-lock.json")
        if "dispatcherPythonInventorySha256" in b:
            shutil.copy(root / "service/modal-requirements.txt", folder / "modal-requirements.txt")
            shutil.copy(root / "deploy/python-source-review.md", folder / "python-source-review.md")
        shutil.copy(root / b["reviewFile"], folder / "source-access-review.md")
        # Small release-specific notices, exact inventory, not the large source archive.
        run("tar", "--sort=name", "--mtime=@0", "--owner=0", "--group=0", "--numeric-owner",
            "-C", str(folder.parent), "-czf", str(dest / SMALL_ASSETS[1]), folder.name)
    index = {"status": REFERENCE_STATUS, "revision": report["revision"],
             "imageIds": {n: report["images"][n]["imageId"] for n in NAMES},
             "sourceInventorySha256": sha(dist/"source-versions.tsv"),
             "ubuntuSourcePackages": len(pairs)-1,
             "ldviewRevision": LDVIEW_REV, "ldviewBinarySha256": LDVIEW_SHA,
             "nodeVersion": NODE_VERSION, "nodeBinarySha256": b["nodeBinarySha256"],
             "ldrawSha256": LDRAW_SHA, "accessMode": b["accessMode"],
             "sourceAccessSha256": sha(BASELINE_PATH),
             "sourceAccessReviewSha256": review_digest,
             "assets": [{"name": name, "size": (dest/name).stat().st_size, "sha256": sha(dest/name)}
                        for name in SMALL_ASSETS]}
    (dest / "public-source-index.json").write_text(json.dumps(index, indent=2) + "\n")
    shutil.copy(dest / "public-source-index.json", out / "public-source-index.json")
    print(json.dumps(index, indent=2))
    print("Verified source references and current notices; no third-party source archive generated", flush=True)


def check_index(index, scan, revision):
    require(index["status"] == REFERENCE_STATUS and index["revision"] == revision,
            "Source references not ready for this revision")
    require(scan["status"] == "NO_HIGH_CRITICAL_REPORTED" and scan["highCriticalTotal"] == 0,
            "Security review blocks distribution")
    require(index["imageIds"] == {n:scan["images"][n]["imageId"] for n in NAMES}, "Source/scan image mismatch")
    require(isinstance(index["ubuntuSourcePackages"], int) and index["ubuntuSourcePackages"] > 0,
            "Missing Ubuntu source inventory")
    require(index["ldviewRevision"] == LDVIEW_REV and index["ldviewBinarySha256"] == LDVIEW_SHA
            and index["nodeVersion"] == NODE_VERSION and index["ldrawSha256"] == LDRAW_SHA,
            "Unreviewed third-party version")
    b = baseline()
    require(index["sourceAccessSha256"] == sha(BASELINE_PATH)
            and index["accessMode"] == b["accessMode"]
            and index["sourceInventorySha256"] == b["sourceInventorySha256"]
            and index["nodeBinarySha256"] == b["nodeBinarySha256"], "Unexpected source access baseline")
    require(HEX.fullmatch(index["sourceAccessReviewSha256"]) and "baselineTag" not in index
            and "baselineIndexSha256" not in index, "Invalid source access record or legacy release reference")
    assets = index["assets"]
    require([a["name"] for a in assets] == list(SMALL_ASSETS)
            and all(0 < a["size"] <= 50*1024*1024 and HEX.fullmatch(a["sha256"]) for a in assets),
            "Only source references and notices may be published")


def release_assets(tag):
    require(re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?",tag),"Invalid release tag")
    repo=os.environ["GITHUB_REPOSITORY"]
    require(repo=="erland/mcp-lego-renderer","Unexpected repository")
    # Authenticated metadata avoids anonymous GitHub API limits. Public access
    # is independently checked with credential-free HEAD on current assets.
    repo_info=json.loads(output("gh","api",f"repos/{repo}"))
    require(repo_info["private"] is False and repo_info.get("visibility")=="public", "Source repository must be public")
    info=json.loads(output("gh","api",f"repos/{repo}/releases/tags/{tag}"))
    require(info["tag_name"]==tag and not info["draft"] and info["published_at"],"Release not published")
    return {a["name"]:a for a in info["assets"]}


def verify_uploaded(index_path, scan_path, revision, tag):
    index=read(index_path); scan=read(scan_path)
    check_index(index,scan,revision)
    inventory=scan_path.parent.parent/"distribution/source-versions.tsv"
    require(sha(inventory)==index["sourceInventorySha256"],"Source inventory evidence mismatch")
    require(len(pairs_from_inventory(inventory))-1==index["ubuntuSourcePackages"],"Source inventory count mismatch")
    needed=index["assets"]+[{"name":"public-source-index.json","size":index_path.stat().st_size,"sha256":sha(index_path)}]
    root = scan_path.resolve().parents[4]
    _, dist, _, report, _ = current_evidence(root)
    b = baseline()
    require(compatible(root, dist, report, b), "Current image dependencies differ from reviewed source access")
    require(verify_access(root, b) == index["sourceAccessReviewSha256"], "Source access review mismatch")
    verify_asset_records(release_assets(tag), needed)
    for item in needed:
        public_head(tag, item["name"])
    print("Release source assets verified against exact local image/source evidence")


def upload(dest, scan_path, revision, tag):
    index_path=dest/"public-source-index.json"
    index=read(index_path)
    check_index(index,read(scan_path),revision)
    assets=release_assets(tag)
    for a in index["assets"]:
        p=dest/a["name"]
        require(p.stat().st_size==a["size"] and sha(p)==a["sha256"],"Local source asset mismatch")
    for p in [dest/a["name"] for a in index["assets"]]+[index_path]:
        if p.name in assets:
            require(assets[p.name].get("digest")=="sha256:"+sha(p)
                    and assets[p.name].get("size")==p.stat().st_size,
                    "Existing source asset differs; never overwrite it: "+p.name)
        else:
            run("gh","release","upload",tag,str(p),"--repo",os.environ["GITHUB_REPOSITORY"])
    verify_uploaded(index_path,scan_path,revision,tag)


if __name__=="__main__":
    cmd=sys.argv[1]
    if cmd=="prepare":
        prepare(Path(sys.argv[2]).resolve(),Path(sys.argv[3]).resolve())
    elif cmd=="upload":
        upload(Path(sys.argv[2]),Path(sys.argv[3]),sys.argv[4],sys.argv[5])
    elif cmd=="verify":
        verify_uploaded(Path(sys.argv[2]),Path(sys.argv[3]),sys.argv[4],sys.argv[5])
    else:
        sys.exit("Unknown public source operation")
