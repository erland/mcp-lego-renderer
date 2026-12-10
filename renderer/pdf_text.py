"""Small internal PDF language catalogue and trusted LDraw colour labels.

No user metadata is accepted, and IDs used by the renderer/BOM are unchanged.
"""
import re
from reportlab.pdfbase.pdfmetrics import stringWidth
from .layout import wrap_label

DEFAULT_LANGUAGE = "sv"

SV = {
    "LEGO building instructions": "LEGO bygginstruktion",
    "Building instructions": "Bygginstruktion",
    "Subassembly {id}": "Delmodell {id}",
    "{parts} physical parts | {steps} steps": "{parts} fysiska delar | {steps} steg",
    "Parts inventory": "Dellista",
    "{parts} physical parts | {first}-{last} of {types} part/colour types":
        "{parts} fysiska delar | {first}-{last} av {types} del-/färgtyper",
    "Colour {code}": "Färg {code}",
    "New-part marking unavailable": "Kantmarkering kunde inte visas",
    "New-part marking not visible in this view": "Kantmarkering syns inte i denna vy",
}

def translator(language=DEFAULT_LANGUAGE):
    if language not in ("sv","en"):
        raise ValueError("unsupported internal PDF language")
    def translate(key,**values):
        return (SV[key] if language=="sv" else key).format(**values)
    return translate

def marker_note(status,language=DEFAULT_LANGUAGE):
    """Suppress routine success captions, retain exceptional guidance."""
    if status in ("All shown parts are new","New parts: magenta edges"):
        return None
    return translator(language)(status)

def colour_names(library):
    # Only the trusted installed palette, never original model metadata.
    if library is None:
        return {}
    try:
        text=(library.root/"LDConfig.ldr").read_text(encoding="utf-8-sig")
    except (OSError,UnicodeError):
        return {}
    result={}
    for line in text.splitlines():
        match=re.match(r"^0\s+!COLOUR\s+([A-Za-z0-9_-]+)\s+CODE\s+(\d+)\b",line,re.I)
        if match and int(match[2]) in library.colors:
            result[int(match[2])]=match[1]
    return result

def colour_label(code,names,language=DEFAULT_LANGUAGE):
    name=names.get(code)
    if name:
        readable=name.replace("_"," ")
        # Keep the code only if the official name is ambiguous.
        if sum(n.replace("_"," ")==readable for n in names.values())>1:
            return f"{readable} ({code})"
        return readable
    return translator(language)("Colour {code}",code=code)

def part_identifier(name):
    """LDraw identifier without .dat, not a claimed LEGO Design/Element ID."""
    return name[:-4] if name.lower().endswith(".dat") else name

def item_lines(name,code,qty,mount,names,language,width):
    """Compact quantity/identifier/colour label, preserving every identifier."""
    tr=translator(language)
    prefix=f"{qty}x "
    # Reserve the actual extra width of the bold quantity.
    available=width-(stringWidth(prefix,"Helvetica-Bold",9)-stringWidth(prefix,"Helvetica",9))
    if mount is not None:
        return wrap_label(prefix+tr("Subassembly {id}",id=mount),available)
    colour=colour_label(code,names,language)
    if len(wrap_label(colour,available))>3:
        colour=tr("Colour {code}",code=code)
    return wrap_label(prefix+part_identifier(name)+" "+colour,available)
