#!/usr/bin/env python3
"""Measure existing local images, without rebuilding, pulling or starting services.

Engine history reports integer bytes per history entry (including metadata-only
entries). RootFS diff IDs identify shared filesystem layers separately: history
is not a guaranteed one-to-one mapping to diff IDs. No disk-saving estimate
is inferred by summing overlapping images or history entries.
"""
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
from urllib.parse import quote

IMAGES = {
    "api": ("lego-api:dev011", ("/opt/ldraw", "/srv/lego/node_modules", "/srv/lego/dist")),
    "dispatcher": ("lego-dispatch:dev011", ("/opt/modal", "/srv/lego/node_modules", "/srv/lego/dist")),
    "renderer": ("lego-worker:dev004", ("/opt/ldraw", "/app/renderer")),
}
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")

def command(*args):
    return subprocess.check_output(args, text=True, timeout=120).rstrip("\n")

class Engine(http.client.HTTPConnection):
    def __init__(self, path):
        super().__init__("localhost", timeout=60)
        self.path = path

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(self.path)

def history(image_id, api_version, socket_path):
    conn = Engine(socket_path)
    try:
        conn.request("GET", f"/v{api_version}/images/{quote(image_id, safe='')}/history")
        response = conn.getresponse()
        if response.status != 200:
            raise RuntimeError(f"Engine history HTTP {response.status}")
        rows = json.loads(response.read())
    finally:
        conn.close()
    return normalize_history(rows)

def normalize_history(rows):
    if not isinstance(rows, list) or not rows:
        raise ValueError("Missing image history")
    result = []
    for index, row in enumerate(rows):
        size = row["Size"]
        if type(size) is not int or size < 0:
            raise ValueError("Invalid history size")
        # No raw CreatedBy, tags, environment or build arguments in evidence.
        instruction = row.get("CreatedBy", "")
        if "COPY" in instruction and "complete.zip" in instruction:
            kind = "ldraw_archive_copy"
        elif "COPY" in instruction and "ldview" in instruction and ".deb" in instruction:
            kind = "ldview_archive_copy"
        elif "apt-get" in instruction:
            kind = "apt_install"
        elif "pip install" in instruction:
            kind = "pip_install"
        else:
            kind = "other"
        result.append({"indexNewestFirst": index, "bytes": size, "kind": kind})
    return result

def package_rows(raw):
    result = []
    for line in raw.splitlines():
        name, version, kib = line.split("\t")
        result.append({"name": name, "version": version,
                       "installedKiB": int(kib) if kib else None})
    if not result:
        raise ValueError("Missing dpkg inventory")
    return sorted(result, key=lambda x: (-(x["installedKiB"] or 0), x["name"]))

def shared_layers(images):
    owners = {}
    for name, info in images.items():
        for layer in set(info["rootfsDiffIds"]):
            owners.setdefault(layer, []).append(name)
    return [{"diffId": layer, "images": sorted(names)}
            for layer, names in sorted(owners.items())]

def isolated(tag, entrypoint, *args):
    return command("docker", "run", "--rm", "--pull", "never", "--network", "none",
                   "--read-only", "--cap-drop", "ALL", "--security-opt",
                   "no-new-privileges", "--user", "10001:10001",
                   "--entrypoint", entrypoint, tag, *args)

def measure_image(tag, directories, api_version, socket_path):
    obj = json.loads(command("docker", "image", "inspect", tag))[0]
    image_id, size = obj["Id"], obj["Size"]
    diffids = obj["RootFS"]["Layers"]
    if (not DIGEST.fullmatch(image_id) or obj["Architecture"] != "amd64"
            or obj["Os"] != "linux" or type(size) is not int or size <= 0
            or not diffids or not all(DIGEST.fullmatch(d) for d in diffids)):
        raise ValueError("Unexpected local image identity or size")
    # Use immutable local ID for all subsequent inspection commands.
    packages = package_rows(isolated(image_id, "dpkg-query", "-W",
        "-f=${binary:Package}\\t${Version}\\t${Installed-Size}\\n"))
    paths = {}
    for path in directories:
        output = isolated(image_id, "du", "-sb", "--", path)
        count, actual = output.split("\t", 1)
        if actual != path or int(count) <= 0:
            raise ValueError("Unexpected directory measurement")
        paths[path] = int(count)
    entries = history(image_id, api_version, socket_path)
    return {"tag": tag, "imageId": image_id, "imageInspectBytes": size,
            "rootfsDiffIds": diffids, "historyEntries": entries,
            "directoryApparentBytes": paths, "osPackages": packages,
            "osPackageInstalledKiB": sum(p["installedKiB"] or 0 for p in packages),
            "osPackagesMissingInstalledSize": sum(p["installedKiB"] is None for p in packages)}

def input_info(path):
    with path.open("rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    return {"bytes": path.stat().st_size, "sha256": digest}

def main():
    root = Path(__file__).resolve().parents[1]
    revision = command("git", "-C", str(root), "rev-parse", "HEAD")
    version = json.loads(command("docker", "version", "--format", "{{json .Server}}"))
    api_version = version["ApiVersion"]
    if not re.fullmatch(r"[0-9]+\.[0-9]+", api_version):
        raise ValueError("Invalid Docker API version")
    host = os.environ.get("DOCKER_HOST") or command("docker", "context", "inspect",
        "--format", "{{.Endpoints.docker.Host}}")
    if not host.startswith("unix://"):
        raise ValueError("Measurement requires a local Unix Docker endpoint")
    images = {name: measure_image(tag, paths, api_version, host[7:])
              for name, (tag, paths) in IMAGES.items()}
    report = {"schemaVersion": 1, "revision": revision, "platform": "linux/amd64",
              "dockerServerVersion": version["Version"], "dockerApiVersion": api_version,
              "inputs": {name: input_info(root / "poc/inputs" / name) for name in
                  ("complete.zip", "ldview-qt5_4.7-ubuntu-24.04.amd64.deb")},
              "images": images, "rootfsLayerOwnership": shared_layers(images)}
    dest = root / "worker/output/deployment/image-size-report.json"
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    for name, info in images.items():
        print(f"IMAGE_SIZE {name} bytes={info['imageInspectBytes']} "
              f"layers={len(info['rootfsDiffIds'])} os_packages={len(info['osPackages'])} "
              f"os_installed_kib={info['osPackageInstalledKiB']}")
        for path, size in info["directoryApparentBytes"].items():
            print(f"IMAGE_DIRECTORY {name} {path} bytes={size}")
        for package in info["osPackages"][:10]:
            print(f"IMAGE_PACKAGE {name} {package['name']} installed_kib={package['installedKiB']}")
    print(f"IMAGE_LAYERS distinct={len(report['rootfsLayerOwnership'])} "
          f"shared={sum(len(x['images']) > 1 for x in report['rootfsLayerOwnership'])}")
    for name, info in report["inputs"].items():
        print(f"IMAGE_INPUT {name} bytes={info['bytes']}")

if __name__ == "__main__":
    main()
