#!/usr/bin/env python3
"""Collect actual notices and exact package/source inventory from the built images.
No network, no registry writes, no automatic license approval.
"""
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tarfile

IMAGES = ("lego-api:dev011", "lego-dispatch:dev011", "lego-worker:dev004")
PREFIXES = ("license", "licence", "copyright", "copying", "notice", "careadme")


def notice_paths():
    for root in (Path("/usr/share/doc"), Path("/usr/share/common-licenses"),
                 Path("/usr/local/share/doc/node"), Path("/srv/lego/node_modules"), Path("/opt/modal/lib")):
        if not root.is_dir():
            continue
        for path in sorted(root.rglob("*")):
            if not path.is_file():
                continue
            if (root.name == "common-licenses" or path.name.lower().startswith(PREFIXES)
                    or (root == Path("/opt/modal/lib") and path.parent.name.endswith(".dist-info")
                        and path.name in ("METADATA", "RECORD", "WHEEL"))):
                yield path
    # Debian packages may share a documentation directory via a symlink.
    # pathlib.rglob does not traverse symlinked directories; inspect each
    # installed package's actual copyright path explicitly.
    packages = subprocess.check_output(
        ["dpkg-query", "-W", "-f=${binary:Package}\\n"], text=True).splitlines()
    for package in packages:
        path = Path("/usr/share/doc") / package.split(":")[0] / "copyright"
        if path.is_file():
            yield path
    # Preserve package metadata and README candidates as evidence, not as
    # proof that the declared license text or attribution is complete.
    modules = Path("/srv/lego/node_modules")
    if modules.is_dir():
        for manifest in sorted(modules.rglob("package.json")):
            if manifest.is_file():
                yield manifest
                for path in sorted(manifest.parent.iterdir()):
                    if path.is_file() and path.name.lower().startswith("readme"):
                        yield path
    library = Path("/opt/ldraw")
    if library.is_dir():
        for path in sorted(library.iterdir()):
            if path.is_file() and (path.name.lower().startswith(PREFIXES)
                                   or path.suffix.lower() in (".txt", ".pdf", ".html")):
                yield path


def inside():
    # Archive regular contents, including package copyright symlinks, at original paths.
    # Restrict dereferenced targets to known documentation/library trees.
    roots = tuple(Path(p) for p in ("/usr/share/doc", "/usr/share/common-licenses",
                  "/usr/local/share/doc/node", "/srv/lego/node_modules", "/opt/ldraw", "/opt/modal/lib"))
    with tarfile.open(fileobj=sys.stdout.buffer, mode="w|gz") as archive:
        for path in sorted(set(notice_paths())):
            resolved = path.resolve(strict=True)
            if not any(resolved.is_relative_to(root) for root in roots):
                raise ValueError(f"Notice target outside allowed directories: {path}")
            data = path.read_bytes()
            info = tarfile.TarInfo(str(path).lstrip("/"))
            info.size = len(data)
            info.mode = 0o644
            archive.addfile(info, io.BytesIO(data))


def main():
    root = Path(__file__).resolve().parents[1]
    out = root / "worker/output/deployment/distribution"
    out.mkdir(parents=True, exist_ok=True)
    records = {}
    source_pairs = set()
    lock = json.loads((root / "service/package-lock.json").read_text())["packages"]
    for image in IMAGES:
        name = image.replace(":", "-")
        image_id = subprocess.check_output(
            ["docker", "image", "inspect", image, "--format", "{{.Id}}"], text=True).strip()
        dest = out / (name + ".notices.tar.gz")
        with dest.open("wb") as stream:
            subprocess.run(["docker", "run", "--rm", "-i", "--network", "none",
                            "--read-only", "--cap-drop", "ALL", "--security-opt",
                            "no-new-privileges", "--entrypoint", "python3", image,
                            "-I", "-B", "-", "--inside"],
                           input=Path(__file__).read_bytes(), stdout=stream, check=True)
        with tarfile.open(dest, "r:gz") as archive:
            members = archive.getmembers()
            assert members and all(m.isfile() and m.size >= 0 for m in members)
            names = {m.name for m in members}
            assert len(names) == len(members), "Duplicate notice path"
            assert any(n.startswith("usr/share/doc/") and n.endswith("/copyright")
                       for n in names), "No OS copyright notices"
            if image != IMAGES[2]:
                assert "usr/local/share/doc/node/LICENSE" in names, "Missing Node license"
                assert any(n.startswith("srv/lego/node_modules/") for n in names)
            assert all(len(archive.extractfile(m).read()) == m.size for m in members)
        source_file = out.parent / (name + ".sources.tsv")
        data = source_file.read_text()
        rows = [line.split("\t") for line in data.splitlines()]
        assert rows and all(len(row) == 4 and all(row) for row in rows)
        source_pairs.update((row[2], row[3]) for row in rows)
        (out / source_file.name).write_text(data)
        missing_os = sorted(row[0] for row in rows
                            if "usr/share/doc/" + row[0].split(":")[0] + "/copyright" not in names)
        scan = json.loads((out.parent / "security" / (name + ".json")).read_text())
        assert scan["Metadata"]["ImageID"] == image_id, "Distribution/scan image mismatch"
        npm_packages = []
        npm_unmatched = []
        with tarfile.open(dest, "r:gz") as archive:
            for result in scan["Results"]:
                if result.get("Type") != "node-pkg":
                    continue
                for package in result.get("Packages") or []:
                    path = package.get("FilePath", "").lstrip("/")
                    if not path.startswith("srv/lego/node_modules/") or not path.endswith("/package.json"):
                        continue
                    key = path.removeprefix("srv/lego/").removesuffix("/package.json")
                    if key not in lock:
                        npm_unmatched.append({"path": path, "version": package.get("Version")})
                        continue
                    assert lock[key]["version"] == package["Version"], "Installed npm version differs from lock"
                    assert path in names, "Missing installed npm metadata"
                    manifest = json.load(archive.extractfile(path))
                    assert manifest["version"] == package["Version"]
                    directory = path.rsplit("/", 1)[0]
                    direct = sorted(n for n in names if n.rsplit("/", 1)[0] == directory)
                    notices = [n for n in direct if n.rsplit("/", 1)[1].lower().startswith(PREFIXES)]
                    readmes = [n for n in direct if n.rsplit("/", 1)[1].lower().startswith("readme")]
                    npm_packages.append({"path": key, "version": package["Version"],
                                         "declaredLicense": lock[key].get("license"),
                                         "noticePaths": notices, "readmeCandidates": readmes,
                                         "needsManualNoticeReview": not bool(notices)})
        coverage = {"osPackageCount": len(rows), "osMissingCopyrightPaths": missing_os,
                    "npmMatchedLockPackageCount": len(npm_packages),
                    "npmPackages": npm_packages, "npmUnmatchedScanEntries": npm_unmatched}
        coverage_path = out / (name + ".coverage.json")
        coverage_path.write_text(json.dumps(coverage, indent=2) + "\n")
        assert json.loads(coverage_path.read_text()) == coverage
        records[name] = {"imageId": image_id, "noticeCount": len(names),
                         "osMissingCopyrightPaths": missing_os,
                         "npmMatchedLockPackageCount": len(npm_packages),
                         "npmPackagesNeedingNoticeReview": [p["path"] for p in npm_packages if p["needsManualNoticeReview"]],
                         "coverageSha256": hashlib.sha256(coverage_path.read_bytes()).hexdigest(),
                         "noticeSha256": hashlib.sha256(dest.read_bytes()).hexdigest(),
                         "sourceInventorySha256": hashlib.sha256(source_file.read_bytes()).hexdigest()}
    python_packages = out.parent / "dispatcher-python-packages.json"
    assert python_packages.is_file(), "Missing Python SDK inventory"
    packages = json.loads(python_packages.read_text())
    assert any(p["name"].lower() == "modal" and p["version"] == "1.4.1" for p in packages)
    (out / python_packages.name).write_bytes(python_packages.read_bytes())
    # Canonical digest of the installed Python license/notice bytes; independent
    # of tar timestamps and ordering. The one missing license is supplemental.
    with tarfile.open(out / "lego-dispatch-dev011.notices.tar.gz", "r:gz") as archive:
        python_notices = sorted(n for n in archive.getnames()
            if n.startswith("opt/modal/lib/") and n.rsplit("/", 1)[1].lower().startswith(PREFIXES))
        assert python_notices
        lines = "".join(n + "\t" + hashlib.sha256(archive.extractfile(n).read()).hexdigest() + "\n"
                        for n in python_notices)
    (out / "dispatcher-python-notices.tsv").write_text(lines)
    install_report = out.parent / "dispatcher-python-install-report.json"
    assert install_report.is_file(), "Missing Python installation evidence"
    (out / install_report.name).write_bytes(install_report.read_bytes())
    (out / "source-versions.tsv").write_text(
        "source\tversion\n" + "".join(f"{p}\t{v}\n" for p, v in sorted(source_pairs)))
    result = {"status": "EVIDENCE_COLLECTED_NOT_APPROVED",
              "revision": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip(),
              "images": records, "sourceVersionPairs": len(source_pairs),
              "dispatcherPythonInventorySha256": hashlib.sha256(python_packages.read_bytes()).hexdigest(),
              "dispatcherPythonNoticesSha256": hashlib.sha256(lines.encode()).hexdigest(),
              "correspondingSourceVerified": False,
              "ownerApprovalRequired": True}
    (out / "distribution-report.json").write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    inside() if sys.argv[1:] == ["--inside"] else main()
