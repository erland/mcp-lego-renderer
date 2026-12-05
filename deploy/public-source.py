#!/usr/bin/env python3
"""Publish source REFERENCES and license evidence, never third-party source archives.
Existing archives remain accessible for their covered builds. Changed dependencies
require a reviewed source-access plan, not an automated collection fallback.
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
SNAPSHOT = "20261130T000000Z"
# The pinned Ubuntu base image may retain a source version superseded in the
# dependency snapshot. Ubuntu USN-8737-2 identifies this exact glibc version
# published 2026-09-10. Fetch its signed historical Sources index, not newer code.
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


def download_index(url, dest):
    # The only GET for source availability is the tiny, pinned JSON index.
    require(url == PUBLIC_URL + baseline()["tag"] + "/public-source-index.json", "Only the source index may be downloaded")
    run("curl", "--fail", "--silent", "--show-error", "--location",
        "--proto", "=https", "--proto-redir", "=https", "--retry", "3",
        "--connect-timeout", "20", "--max-time", "60", "--max-filesize", "65536",
        "--output", str(dest), url)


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


BASELINE_PATH = Path(__file__).with_name("source-reuse-baseline.json")
PUBLIC_REPO = "erland/mcp-lego-renderer"
PUBLIC_URL = "https://github.com/" + PUBLIC_REPO + "/releases/download/"
REFERENCE_STATUS = "CORRESPONDING_SOURCE_REFERENCED"
SMALL_ASSETS = ("THIRD-PARTY-SOURCES.md", "third-party-notices.tar.gz")


def baseline():
    return read(BASELINE_PATH)


def verify_asset_records(records, needed):
    for item in needed:
        a = records.get(item["name"], {})
        require(a.get("state") == "uploaded" and a.get("size") == item["size"]
                and a.get("digest") == "sha256:" + item["sha256"],
                "Missing or mismatched release source asset: " + item["name"])


def anonymous_assets(tag):
    # No GH_TOKEN, credentials, or authenticated visibility fallback.
    require(re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?", tag), "Invalid public tag")
    info = json.loads(output("curl", "--fail", "--silent", "--show-error",
                             "--proto", "=https", "--retry", "3", "--max-time", "60",
                             "https://api.github.com/repos/" + PUBLIC_REPO + "/releases/tags/" + tag))
    require(info["tag_name"] == tag and not info["draft"] and info["published_at"], "Source release unavailable")
    return {a["name"]: a for a in info["assets"]}


def public_head(tag, name):
    # Check anonymous asset access without downloading 1.23 GB again.
    require(re.fullmatch(r"[A-Za-z0-9._-]+", name), "Unsafe asset name")
    run("curl", "--fail", "--silent", "--show-error", "--head", "--location",
        "--proto", "=https", "--proto-redir", "=https", "--retry", "3",
        "--connect-timeout", "20", "--max-time", "90", "--output", os.devnull,
        PUBLIC_URL + tag + "/" + name)


def verify_baseline(b):
    needed = b["assets"] + [{"name": "public-source-index.json",
                             "size": b["indexSize"], "sha256": b["indexSha256"]}]
    verify_asset_records(anonymous_assets(b["tag"]), needed)
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "index.json"
        download_index(PUBLIC_URL + b["tag"] + "/public-source-index.json", path)
        require(sha(path) == b["indexSha256"] and path.stat().st_size == b["indexSize"],
                "Published baseline index differs")
        i = read(path)
        require(i["status"] == "CORRESPONDING_SOURCE_COLLECTED" and i["revision"] == b["revision"]
                and i["sourceInventorySha256"] == b["sourceInventorySha256"]
                and i["nodeBinarySha256"] == b["nodeBinarySha256"]
                and i["ldviewRevision"] == LDVIEW_REV and i["ldviewBinarySha256"] == LDVIEW_SHA
                and i["nodeVersion"] == NODE_VERSION and i["ldrawSha256"] == LDRAW_SHA
                and i["assets"] == b["assets"], "Baseline provenance mismatch")
    for item in b["assets"]:
        public_head(b["tag"], item["name"])
    return i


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
    """Technical verification, not legal approval of third-party distribution."""
    mode = b.get("accessMode")
    if mode == "existing-archive":
        return verify_baseline(b)
    require(mode == "reviewed-upstream", "Unknown source access mode")
    # For a changed dependency baseline, the owner reviews actual GPL/LGPL etc.
    # obligations and documents the real arrangements, not a generic promise.
    review = root / "deploy/source-access-review.md"
    require(review.is_file() and not review.is_symlink()
            and HEX.fullmatch(b.get("reviewSha256", ""))
            and sha(review) == b["reviewSha256"]
            and len(review.read_text().strip()) >= 100,
            "Reviewed external source-access record is missing or changed")
    urls = b.get("reviewedAccessUrls", [])
    require(isinstance(urls, list) and urls and len(urls) <= 500
            and all(isinstance(u, str) and re.fullmatch(r"https://[^\s]+", u) for u in urls),
            "No reviewed source-access locations")
    for url in urls:
        # Metadata-only check; never download source files.
        run("curl", "--fail", "--silent", "--show-error", "--head", "--location",
            "--proto", "=https", "--proto-redir", "=https", "--retry", "2",
            "--connect-timeout", "15", "--max-time", "60", "--output", os.devnull, url)
    return {}


def compatible(root, dist, report, b):
    if sha(dist / "source-versions.tsv") != b["sourceInventorySha256"]:
        return False
    if {n: report["images"][n]["sourceInventorySha256"] for n in NAMES} != b["imageSourceInventories"]:
        return False
    required = {"worker/deps.Dockerfile", "worker/Dockerfile", "worker/Dockerfile.dockerignore",
                "worker/deps.Dockerfile.dockerignore", "service/Dockerfile", "service/Dockerfile.dockerignore",
                "service/package.json", "service/package-lock.json", "service/tsconfig.json",
                "deploy/build-renderer.sh", "deploy/build-services.sh", "deploy/collect-distribution.py",
                "deploy/notices", "poc/.dockerignore"}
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
    if b["accessMode"] == "existing-archive":
        lines.append("The previously published corresponding-source archive remains available for these exact dependencies.")
        lines.append("[Verified archive and index](" + PUBLIC_URL + b["tag"] + "/public-source-index.json)")
        for a in b["assets"]:
            lines.append("- [" + a["name"] + "](" + PUBLIC_URL + b["tag"] + "/" + a["name"] +
                         ") — SHA-256 " + a["sha256"])
        lines += ["", "Download both parts, verify their SHA-256 and concatenate in numeric order before tar extraction.",
                  "Retain this archive for as long as any referencing images are distributed."]
    else:
        lines.append("[Reviewed source-access arrangements](https://github.com/" + PUBLIC_REPO +
                     "/blob/" + revision + "/deploy/source-access-review.md)")
        lines.extend("- " + url for url in b["reviewedAccessUrls"])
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
    return "\n".join(lines)


def prepare(root, dest):
    out, dist, scan, report, pairs = current_evidence(root)
    b = baseline()
    require(compatible(root, dist, report, b),
            "Third-party dependencies/build inputs changed: review source availability and update "
            "deploy/source-reuse-baseline.json; no source archive will be collected. See docs/private-pilot-release.md.")
    verify_access(root, b)
    require(not dest.exists(), "Use a fresh source bundle directory")
    dest.mkdir(parents=True)
    (dest / SMALL_ASSETS[0]).write_text(source_links(root, pairs, report, b))
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp) / "notices"
        shutil.copytree(dist, folder)
        shutil.copytree(root / "deploy/notices", folder / "supplemental-notices")
        shutil.copy(root / "service/package-lock.json", folder / "npm-package-lock.json")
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
             "assets": [{"name": name, "size": (dest/name).stat().st_size, "sha256": sha(dest/name)}
                        for name in SMALL_ASSETS]}
    if b["accessMode"] == "existing-archive":
        index.update(baselineTag=b["tag"], baselineIndexSha256=b["indexSha256"])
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
    if b["accessMode"] == "existing-archive":
        require(index["baselineTag"] == b["tag"] and index["baselineIndexSha256"] == b["indexSha256"],
                "Unexpected archived source reference")
    assets = index["assets"]
    require([a["name"] for a in assets] == list(SMALL_ASSETS)
            and all(0 < a["size"] <= 50*1024*1024 and HEX.fullmatch(a["sha256"]) for a in assets),
            "Only source references and notices may be published")


def release_assets(tag):
    require(re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?",tag),"Invalid release tag")
    repo=os.environ["GITHUB_REPOSITORY"]
    require(repo=="erland/mcp-lego-renderer","Unexpected repository")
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
    verify_access(root, b)
    verify_asset_records(anonymous_assets(tag), needed)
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
