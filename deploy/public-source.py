#!/usr/bin/env python3
"""Collect and verify exact corresponding-source materials BEFORE image distribution.

Only the release workflow uploads these public source assets. CI prepares them
without a registry login or release write token. No legal approval is inferred
from collecting files; previously reviewed dependency/license baseline is fixed.
"""
import csv
import hashlib
import html
from datetime import datetime, timezone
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
NODE_KEYS = "481637f813e912c4aa3622d7964ab426c97b8e8d"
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


def download(url, dest):
    run("curl", "--fail", "--silent", "--show-error", "--location",
        "--proto", "=https", "--proto-redir", "=https", "--retry", "4",
        "--retry-all-errors", "--connect-timeout", "20", "--max-time", "1800",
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


def source_snapshots(pairs):
    """Select a pinned archive for each exact installed source/version pair."""
    groups = {}
    for pair in sorted(pairs):
        groups.setdefault(HISTORICAL_SOURCES.get(pair, SNAPSHOT), []).append(pair)
    return groups


def check_dscs(folder, expected):
    """APT authenticates downloads against signed Sources indices. Independently
    require every exact .dsc and all its SHA-256-listed source files."""
    found = set()
    for path in sorted(folder.glob("*.dsc")):
        text = path.read_text()
        source = re.search(r"^Source: (\S+)$", text, re.M)
        version = re.search(r"^Version: (\S+)$", text, re.M)
        checks = re.search(r"^Checksums-Sha256:\n((?: [^\n]+\n)+)", text, re.M)
        require(source and version and checks, f"Incomplete source record: {path.name}")
        pair = (source[1], version[1])
        require(pair not in found, f"Duplicate source record: {pair}")
        for line in checks[1].splitlines():
            digest, size, name = line.split()
            require(HEX.fullmatch(digest) and re.fullmatch(r"[A-Za-z0-9.+_~\-]+", name)
                    and name not in (".", ".."), "Unsafe source file record")
            f = folder / name
            require(f.is_file() and not f.is_symlink() and f.stat().st_size == int(size)
                    and sha(f) == digest, f"Source file missing or corrupt: {name}")
        found.add(pair)
    require(found == expected, f"Source inventory mismatch: missing={sorted(expected-found)} extra={sorted(found-expected)}")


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


def collect(root, dest):
    out = root / "worker/output/deployment"
    dist = out / "distribution"
    scan = read(out / "security/scan-summary.json")
    report = check_notices(root, dist, scan)
    pairs = pairs_from_inventory(dist / "source-versions.tsv")
    require(report["sourceVersionPairs"] == len(pairs), "Source count mismatch")
    # Cross-check source inventory against every installed binary/source pair.
    union = set()
    for name in NAMES:
        for line in (dist / (name + ".sources.tsv")).read_text().splitlines():
            _, _, package, version = line.split("\t")
            union.add((package, version))
    require(union == pairs, "Incomplete installed source inventory")
    require(not dest.exists(), "Use a fresh source bundle directory")
    dest.mkdir(parents=True)
    with tempfile.TemporaryDirectory(prefix="lego-source-") as tmp:
        bundle = Path(tmp) / "corresponding-source"
        bundle.mkdir()
        shutil.copytree(dist, bundle / "notices-and-inventory")
        shutil.copytree(root / "deploy/notices", bundle / "supplemental-notices")
        shutil.copy(root / "deploy/third-party.md", bundle / "THIRD-PARTY.md")
        shutil.copy(root / "service/package-lock.json", bundle / "npm-package-lock.json")
        # Preserve exact build/install instructions alongside upstream materials.
        for name in ("worker/deps.Dockerfile","worker/Dockerfile","service/Dockerfile",
                     "deploy/build-renderer.sh","deploy/build-services.sh","deploy/public-source.py"):
            p = bundle / "build-instructions" / name
            p.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(root / name, p)
        ubuntu = bundle / "ubuntu"
        ubuntu.mkdir()
        ubuntu_pairs = pairs - {("ldview","4.7")}
        # APT validates signed Sources indices and downloaded source-file hashes.
        # Historical exceptions are pinned to exact source/version pairs; no
        # fallback to a newer version or unsigned source repository.
        groups = source_snapshots(ubuntu_pairs)
        for snapshot, group in sorted(groups.items(), key=lambda item: item[0] != SNAPSHOT):
            args = [p+"="+v for p,v in group]
            suites = "noble noble-updates noble-security noble-backports" if snapshot == SNAPSHOT else "noble-updates noble-security"
            components = "main universe restricted multiverse" if snapshot == SNAPSHOT else "main"
            run("docker","run","--rm","--user","0:0","--entrypoint","bash",
                "-v",str(ubuntu)+":/source","-w","/source","lego-worker-deps:dev004",
                "-euc",'''
snapshot="$1"; suites="$2"; components="$3"; owner="$4"; shift 4
rm -f /etc/apt/sources.list /etc/apt/sources.list.d/*
rm -rf /var/lib/apt/lists/*
printf 'Types: deb-src\nURIs: https://snapshot.ubuntu.com/ubuntu/%s\nSuites: %s\nComponents: %s\nSigned-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg\nCheck-Valid-Until: no\n' "$snapshot" "$suites" "$components" > /etc/apt/sources.list.d/sources.sources
retry-apt apt-get -o APT::Update::Error-Mode=any update
retry-apt apt-get --download-only --only-source source "$@"
chown -R "$owner" /source
''',"source",snapshot,suites,components,f'{os.getuid()}:{os.getgid()}',*args)
        # Preserve the selected signed archive for every exact source/version.
        (bundle / "ubuntu-source-snapshots.tsv").write_text(
            "source\tversion\tsnapshot\n" + "".join(
                f"{p}\t{v}\t{snapshot}\n" for snapshot, group in sorted(groups.items())
                for p, v in group))
        # apt may leave partial directories on errors; do not archive them.
        check_dscs(ubuntu, ubuntu_pairs)
        require(all(p.is_file() and not p.is_symlink() for p in ubuntu.iterdir()), "Unexpected APT source entry")
        print(f"Verified {len(ubuntu_pairs)} exact Ubuntu source packages",flush=True)
        # The published upstream LDView asset hash and its exact tag have been
        # reviewed. Archive the entire commit, including packaging/build scripts.
        upstream = bundle / "ldview"
        upstream.mkdir()
        deb = root / "poc/inputs/ldview-qt5_4.7-ubuntu-24.04.amd64.deb"
        require(sha(deb) == LDVIEW_SHA, "Unreviewed LDView binary")
        download("https://codeload.github.com/tcobbs/ldview/tar.gz/"+LDVIEW_REV, upstream/"ldview-4.7-source.tar.gz")
        with tarfile.open(upstream/"ldview-4.7-source.tar.gz") as t:
            names={n.split("/",1)[1] for n in t.getnames() if "/" in n}
            require({"license.txt","QT/debian/rules","QT/debian/control","QT/makedeb",
                     ".github/workflows/release.yml"}.issubset(names),"Incomplete upstream LDView source")
        (upstream/"PROVENANCE.txt").write_text(
            f"Upstream release v4.7, commit {LDVIEW_REV}\n"
            f"Unmodified Ubuntu 24.04 Qt5 .deb SHA256 {LDVIEW_SHA}\n"
            "https://github.com/tcobbs/ldview/releases/tag/v4.7\n"
            "Upstream build-ubuntu job invokes QT/makedeb, with QT/debian/rules and control.\n")
        # Node official signed checksums, and exact binary comparison with both images.
        node = bundle / "node"
        node.mkdir()
        binary = f"node-{NODE_VERSION}-linux-x64.tar.xz"
        source = f"node-{NODE_VERSION}.tar.xz"
        for name in ("SHASUMS256.txt.asc", binary, source):
            download(f"https://nodejs.org/dist/{NODE_VERSION}/{name}", node/name)
        download("https://raw.githubusercontent.com/nodejs/release-keys/"+NODE_KEYS+"/gpg/pubring.kbx",node/"pubring.kbx")
        run("gpgv","--keyring",str(node/"pubring.kbx"),"--output",str(node/"SHASUMS256.txt"),str(node/"SHASUMS256.txt.asc"))
        signed = {line.split()[-1].lstrip("*"):line.split()[0] for line in
                  (node/"SHASUMS256.txt").read_text().splitlines() if len(line.split())==2}
        for name in (source,binary):
            require(signed.get(name)==sha(node/name), "Node signed checksum mismatch")
        with tarfile.open(node/binary,"r:xz") as t:
            with t.extractfile(f"node-{NODE_VERSION}-linux-x64/bin/node") as f:
                digest=hashlib.file_digest(f,"sha256").hexdigest()
        for image in ("lego-api:dev011","lego-dispatch:dev011"):
            actual=output("docker","run","--rm","--network","none","--entrypoint","sha256sum",image,"/usr/local/bin/node").split()[0]
            require(actual==digest,"Installed Node binary differs from signed upstream binary")
        (node/binary).unlink()  # only source, signed checksum and provenance distributed
        # LDraw is CC BY/CC0 data already shipped with attribution; do not duplicate it.
        library = root / "poc/inputs/complete.zip"
        require(sha(library)==LDRAW_SHA,"Unreviewed LDraw archive")
        (bundle/"LDraw-source.txt").write_text("Original LDraw archive: https://library.ldraw.org/library/updates/complete.zip\nSHA-256 "+LDRAW_SHA+"\nLicense: https://www.ldraw.org/docs-main/licenses/legal-info.html\nThe original data and attribution are present in the distributed images.\n")
        # Last reviewed npm notice gap: derive the copyright and license from
        # the author's own MIT-license service data and exact template, not
        # from a guessed copyright year or a mutable/unavailable website.
        # The service uses the current year for the bare hostname (load-options.js).
        notices=bundle/"supplemental-notices"
        mit_rev="52b34028e15bfa96c8385d768c5ef82099e9dbfe"
        with tempfile.TemporaryDirectory() as metadata:
            p=Path(metadata)
            for rel,blob in (("users/jsumners.json","ecd7b38c6127119bcf98e6429660d02edf9d5c57"),
                             ("licenses/MIT.ejs","a3eda69a75e6716d336d5f918aa5da345cc43602")):
                f=p/Path(rel).name
                download(f"https://raw.githubusercontent.com/remy/mit-license/{mit_rev}/{rel}",f)
                require(output("git","hash-object",str(f))==blob,"Hosted MIT notice source mismatch")
            holder=read(p/"jsumners.json")
            require(holder["copyright"]=="James Sumners","Unexpected MIT copyright holder")
            paragraphs=re.findall(r"<p>(.*?)</p>",(p/"MIT.ejs").read_text(),re.S)
            require(len(paragraphs)==4 and paragraphs[0]=="Copyright © <%- info %>","Unexpected MIT template")
            year=datetime.now(timezone.utc).year
            paragraphs[0]=f"Copyright © {year} {holder['copyright']} <{holder['email']}>"
            notice="The MIT License (MIT)\n\n"+"\n\n".join(" ".join(html.unescape(x).split()) for x in paragraphs)+"\n"
            require("Permission is hereby granted" in notice and "THE SOFTWARE IS PROVIDED" in notice,"Incomplete MIT notice")
            (notices/"abstract-logging-2.0.1-LICENSE.txt").write_text(notice)
            (notices/"abstract-logging-2.0.1-PROVENANCE.txt").write_text(
                "The installed README references https://jsumners.mit-license.org/.\n"
                "License text reconstructed from the author's data and exact upstream template, not a live page capture.\n"
                f"https://github.com/remy/mit-license/tree/{mit_rev}\n"
                "users/jsumners.json blob ecd7b38c6127119bcf98e6429660d02edf9d5c57\n"
                "licenses/MIT.ejs blob a3eda69a75e6716d336d5f918aa5da345cc43602\n"
                "lib/load-options.js supplies the current year for the bare hostname; routes/get.js renders the holder/email.\n"
                f"Rendered year {year} follows that upstream rule, not an asserted original publication year.\n")
        (bundle/"README.txt").write_text(
            "Corresponding third-party source and notices for the three images in this release.\n"
            "Ubuntu files are exact signed snapshot source packages (.dsc and listed files).\n"
            "LDView archive includes the exact upstream release commit and packaging scripts.\n"
            "Node archive is the exact signed upstream source; LDraw link and hash identify the original data shipped in the images.\n"
            "Third-party licensing is independent of licensing of the project's own code.\n")
        # Chunk a single tar stream, below GitHub's 2 GiB per asset limit.
        # No intermediate second full tar archive, deterministic ordering/metadata.
        prefix=dest/"third-party-source.tar.part-"
        with sp.Popen(["tar","--sort=name","--mtime=@0","--owner=0","--group=0","--numeric-owner",
                       "-C",str(bundle.parent),"-cf","-",bundle.name],stdout=sp.PIPE) as t:
            try:
                run("split","-b","900M","-d","-a","3","-",str(prefix),stdin=t.stdout)
            finally:
                t.stdout.close()
            require(t.wait()==0,"Source archive creation failed")
        parts=sorted(dest.glob("third-party-source.tar.part-*"))
        require(parts and all(p.stat().st_size>0 for p in parts),"Missing source archive")
        index={"status":"CORRESPONDING_SOURCE_COLLECTED","revision":report["revision"],
               "imageIds":{n:report["images"][n]["imageId"] for n in NAMES},
               "sourceInventorySha256":sha(dist/"source-versions.tsv"),
               "ubuntuSourcePackages":len(ubuntu_pairs),"ldviewRevision":LDVIEW_REV,
               "ldviewBinarySha256":LDVIEW_SHA,"nodeVersion":NODE_VERSION,
               "nodeBinarySha256":digest,"ldrawSha256":LDRAW_SHA,
               "assets":[{"name":p.name,"size":p.stat().st_size,"sha256":sha(p)} for p in parts]}
        (dest/"public-source-index.json").write_text(json.dumps(index,indent=2)+"\n")
        shutil.copy(dest/"public-source-index.json",out/"public-source-index.json")
        print(json.dumps(index,indent=2))



BASELINE_PATH = Path(__file__).with_name("source-reuse-baseline.json")
PUBLIC_REPO = "erland/mcp-lego-renderer"
PUBLIC_URL = "https://github.com/" + PUBLIC_REPO + "/releases/download/"
REUSE_STATUS = "CORRESPONDING_SOURCE_REUSED"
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
        download(PUBLIC_URL + b["tag"] + "/public-source-index.json", path)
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


def compatible(root, dist, report, b):
    if sha(dist / "source-versions.tsv") != b["sourceInventorySha256"]:
        return False
    if {n: report["images"][n]["sourceInventorySha256"] for n in NAMES} != b["imageSourceInventories"]:
        return False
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
             "These are the original distributor references for the exact shipped versions. "
             "The complete verified corresponding-source archive below is retained for recipients; "
             "the upstream links do not replace our source availability obligation.", "",
             "## Complete corresponding-source archive (unchanged dependencies)",
             "[Verified archive and index](" + PUBLIC_URL + b["tag"] + "/public-source-index.json)"]
    for a in b["assets"]:
        lines.append("- [" + a["name"] + "](" + PUBLIC_URL + b["tag"] + "/" + a["name"] +
                     ") — SHA-256 " + a["sha256"])
    lines += ["", "Download both parts, verify their SHA-256 and concatenate in numeric order before tar extraction.",
              "Retain this archive for as long as any referencing images are distributed.",
              "", "## Original distributors",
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
              "The baseline archive also contains reviewed supplemental notices. "
              "The LDraw data is already shipped with its attribution in the images.", ""]
    return "\n".join(lines)


def prepare(root, dest):
    out, dist, scan, report, pairs = current_evidence(root)
    b = baseline()
    if not compatible(root, dist, report, b):
        print("Third-party baseline changed: full corresponding-source collection required", flush=True)
        return collect(root, dest)
    old = verify_baseline(b)  # unavailable or altered archive fails closed, not a silent skip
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
    index = {**old, "status": REUSE_STATUS, "revision": report["revision"],
             "imageIds": {n: report["images"][n]["imageId"] for n in NAMES},
             "baselineTag": b["tag"], "baselineIndexSha256": b["indexSha256"],
             "assets": [{"name": name, "size": (dest/name).stat().st_size, "sha256": sha(dest/name)}
                        for name in SMALL_ASSETS]}
    (dest / "public-source-index.json").write_text(json.dumps(index, indent=2) + "\n")
    shutil.copy(dest / "public-source-index.json", out / "public-source-index.json")
    print(json.dumps(index, indent=2))
    print("Verified published corresponding source reused; no redundant source download", flush=True)


def check_index(index, scan, revision):
    require(index["status"] in ("CORRESPONDING_SOURCE_COLLECTED", REUSE_STATUS) and index["revision"]==revision,
            "Source evidence not ready for this revision")
    require(index["imageIds"]=={n:scan["images"][n]["imageId"] for n in NAMES},"Source/scan image mismatch")
    require(isinstance(index["ubuntuSourcePackages"],int) and index["ubuntuSourcePackages"]>0,
            "Missing Ubuntu sources")
    require(index["ldviewRevision"]==LDVIEW_REV and index["ldviewBinarySha256"]==LDVIEW_SHA
            and index["nodeVersion"]==NODE_VERSION and index["ldrawSha256"]==LDRAW_SHA,
            "Unreviewed third-party version")
    require(HEX.fullmatch(index["sourceInventorySha256"]) and HEX.fullmatch(index["nodeBinarySha256"]),
            "Missing source provenance")
    assets=index["assets"]
    if index["status"] == REUSE_STATUS:
        b = baseline()
        require(index["baselineTag"] == b["tag"] and index["baselineIndexSha256"] == b["indexSha256"]
                and index["sourceInventorySha256"] == b["sourceInventorySha256"]
                and index["nodeBinarySha256"] == b["nodeBinarySha256"], "Unexpected reused source baseline")
        require([a["name"] for a in assets] == list(SMALL_ASSETS)
                and all(0 < a["size"] <= 50*1024*1024 and HEX.fullmatch(a["sha256"]) for a in assets),
                "Invalid reused-source asset index")
    else:
        require(assets and all(a["name"]==f"third-party-source.tar.part-{i:03d}"
                               and 0<a["size"]<=900*1024*1024 and HEX.fullmatch(a["sha256"])
                               for i,a in enumerate(assets)),"Invalid source asset index")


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
    if index["status"] == REUSE_STATUS:
        root = scan_path.resolve().parents[4]
        _, dist, _, report, _ = current_evidence(root)
        b = baseline()
        require(compatible(root, dist, report, b), "Current image dependencies differ from reused source")
        verify_baseline(b)
        verify_asset_records(anonymous_assets(tag), needed)
        for item in needed:
            public_head(tag, item["name"])
    else:
        verify_asset_records(release_assets(tag), needed)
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
    elif cmd=="collect":
        collect(Path(sys.argv[2]).resolve(),Path(sys.argv[3]).resolve())
    elif cmd=="upload":
        upload(Path(sys.argv[2]),Path(sys.argv[3]),sys.argv[4],sys.argv[5])
    elif cmd=="verify":
        verify_uploaded(Path(sys.argv[2]),Path(sys.argv[3]),sys.argv[4],sys.argv[5])
    else:
        sys.exit("Unknown public source operation")
