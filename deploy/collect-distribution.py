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
                 Path("/usr/local/share/doc/node"), Path("/srv/lego/node_modules")):
        if not root.is_dir():
            continue
        for path in sorted(root.rglob("*")):
            if not path.is_file():
                continue
            if root.name == "common-licenses" or path.name.lower().startswith(PREFIXES):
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
                  "/usr/local/share/doc/node", "/srv/lego/node_modules", "/opt/ldraw"))
    with tarfile.open(fileobj=sys.stdout.buffer, mode="w|gz") as archive:
        for path in notice_paths():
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
        records[name] = {"imageId": image_id, "noticeCount": len(names),
                         "noticeSha256": hashlib.sha256(dest.read_bytes()).hexdigest(),
                         "sourceInventorySha256": hashlib.sha256(source_file.read_bytes()).hexdigest()}
    (out / "source-versions.tsv").write_text(
        "source\tversion\n" + "".join(f"{p}\t{v}\n" for p, v in sorted(source_pairs)))
    result = {"status": "EVIDENCE_COLLECTED_NOT_APPROVED",
              "revision": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip(),
              "images": records, "sourceVersionPairs": len(source_pairs),
              "correspondingSourceVerified": False,
              "ownerApprovalRequired": True}
    (out / "distribution-report.json").write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    inside() if sys.argv[1:] == ["--inside"] else main()
