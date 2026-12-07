"""API-only trusted validation index. The renderer's Library.load is unchanged."""
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
from . import core

SCHEMA_VERSION = 1
SOURCE_SHA256 = "5aa29ab0e89f8956922eb3ccee8bdc98b99c1b51f2766ca3419315b9ad210241"
# Verified full-library sets from IMP-001C. Updating the locked archive requires
# a reviewed update to these constants, generator and exact-equivalence evidence.
PARTS_SHA256 = "7495b5a3ff338a48da25eecfd429d490771062e59d91bd56b4952c14433a9d44"
COLORS_SHA256 = "fa5ca9388d51647964ca879d663b96b5f10d34d2160fa78be9af1e45798da035"
MAX_INDEX_BYTES = 2 * 1024 * 1024
INDEX_NAME = "validation-index.json"
PIN = Path(__file__).with_name("ldraw-index.sha256")

def sha(data):
    return hashlib.sha256(data).hexdigest()

def canonical(value):
    return (json.dumps(value, sort_keys=True, ensure_ascii=True,
                       separators=(",", ":"), allow_nan=False) + "\n").encode("ascii")

def core_digest():
    return sha(Path(core.__file__).read_bytes())

def set_digest(values):
    return sha(json.dumps(values).encode())

def valid_part(name):
    return (isinstance(name, str) and name == name.lower()
            and name.endswith(".dat") and core.NAME.fullmatch(name) is not None)

def valid_primitive(name):
    if not isinstance(name, str) or not name or len(name) > 512 or "\\" in name:
        return False
    p = PurePosixPath(name)
    return (not p.is_absolute() and p.as_posix() == name
            and all(x not in (".", "..") for x in p.parts)
            and p.suffix.lower() == ".dat" and not any(ord(c)<32 or ord(c)==127 for c in name))

def sorted_unique(values, predicate):
    return (type(values) is list and all(predicate(v) for v in values)
            and values == sorted(set(values)))

def decode(raw, expected):
    if (len(raw) > MAX_INDEX_BYTES or re.fullmatch(r"[a-f0-9]{64}", expected) is None
            or sha(raw) != expected):
        raise ValueError("Invalid trusted LDraw index checksum")
    value = json.loads(raw)
    if (type(value) is not dict or set(value) != {"schemaVersion","sourceSha256",
            "coreSha256","parts","colors","primitives","excludedPrimitiveNames"}
            or type(value["schemaVersion"]) is not int
            or value["schemaVersion"] != SCHEMA_VERSION
            or value["sourceSha256"] != SOURCE_SHA256 or value["coreSha256"] != core_digest()
            or canonical(value) != raw):
        raise ValueError("Invalid trusted LDraw index version or format")
    parts, colors, primitives, excluded = (value[k] for k in
            ("parts","colors","primitives","excludedPrimitiveNames"))
    if (not sorted_unique(parts, valid_part) or not sorted_unique(colors, lambda c:type(c) is int and c>=0)
            or not sorted_unique(primitives, valid_primitive)
            or not sorted_unique(excluded, valid_part)
            or len(parts)!=25235 or len(colors)!=322 or not primitives
            or set_digest(parts)!=PARTS_SHA256 or set_digest(colors)!=COLORS_SHA256
            or set(parts).intersection(excluded)):
        raise ValueError("Invalid trusted LDraw index sets")
    return value

def read_index(root):
    root = Path(root).resolve(strict=True)
    file = root / INDEX_NAME
    if not file.is_file() or file.is_symlink() or not PIN.is_file() or PIN.is_symlink():
        raise ValueError("Missing trusted LDraw index")
    with PIN.open("rb") as stream:
        pin = stream.read(66)
    if len(pin)!=65 or not pin.endswith(b"\n"):
        raise ValueError("Invalid trusted LDraw index pin")
    with file.open("rb") as stream:
        raw = stream.read(MAX_INDEX_BYTES+1)
    return decode(raw, pin[:-1].decode("ascii"))

def load(root):
    value = read_index(root)
    return core.Library(Path(root), frozenset(value["parts"]), frozenset(value["colors"]))
