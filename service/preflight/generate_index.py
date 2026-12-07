"""Build the API index offline from the already hash-verified renderer image."""
import json
from pathlib import Path
import shutil
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from renderer.core import Library
from renderer import ldraw_index as idx

PREFIXES = ("license","licence","copyright","copying","notice","careadme")

def generate(root, out):
    provenance = json.loads(Path("/opt/renderer-provenance.json").read_text())
    if provenance.get("ldraw_sha256") != idx.SOURCE_SHA256:
        raise ValueError("Unexpected locked LDraw archive provenance")
    lib = Library.load(root)
    # Keep every primitive relative path, including resolution subdirectories.
    primitives = sorted(p.relative_to(root/"p").as_posix()
                        for p in (root/"p").rglob("*")
                        if p.is_file() and p.suffix.lower()==".dat")
    excluded = sorted(p.name for p in (root/"parts").iterdir()
                      if idx.valid_part(p.name) and p.is_file() and not p.is_symlink()
                      and (root/"p"/p.name).exists())
    value = {"schemaVersion":idx.SCHEMA_VERSION,"sourceSha256":idx.SOURCE_SHA256,
             "coreSha256":idx.core_digest(),"parts":sorted(lib.parts),
             "colors":sorted(lib.colors),"primitives":primitives,
             "excludedPrimitiveNames":excluded}
    raw = idx.canonical(value)
    digest = idx.sha(raw)
    idx.decode(raw,digest)
    dest = out/"ldraw"
    dest.mkdir(parents=True)
    # Preserve the exact existing distribution notice inventory and original
    # color definitions/attribution, but no geometry or archive layers.
    for p in sorted(root.iterdir()):
        if p.is_file() and (p.name=="LDConfig.ldr" or p.name.lower().startswith(PREFIXES)
                            or p.suffix.lower() in (".txt",".pdf",".html")):
            if not p.resolve(strict=True).is_relative_to(root):
                raise ValueError("LDraw notice outside library")
            shutil.copyfile(p,dest/p.name)
            (dest/p.name).chmod(0o444)
    (dest/idx.INDEX_NAME).write_bytes(raw)
    (dest/idx.INDEX_NAME).chmod(0o444)
    (out/"ldraw-index.sha256").write_text(digest+"\n",encoding="ascii")
    (out/"ldraw-index.sha256").chmod(0o444)
    print("LDRAW_INDEX_GENERATED "+json.dumps({"bytes":len(raw),"sha256":digest,
              "parts":len(lib.parts),"colors":len(lib.colors),
              "primitives":len(primitives),"excludedPrimitiveNames":len(excluded)},sort_keys=True))

if __name__=="__main__":
    generate(Path(sys.argv[1]).resolve(strict=True),Path(sys.argv[2]))
