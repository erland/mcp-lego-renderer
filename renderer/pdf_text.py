"""Small internal PDF language catalogue and trusted LDraw colour labels.

No user metadata is accepted, and IDs used by the renderer/BOM are unchanged.
"""
import re
from .layout import wrap_label

DEFAULT_LANGUAGE = "sv"

SV = {
    "LEGO building instructions": "LEGO bygginstruktion",
    "Building instructions": "Bygginstruktion",
    "Main model": "Huvudmodell",
    "Subassembly {id}": "Delmodell {id}",
    "Step {number}": "Steg {number}",
    "Add parts | {chunk}/{chunks} | {total} cumulative physical parts":
        "Nya delar | {chunk}/{chunks} | {total} delar hittills",
    " | Build {copies} copies total; per copy": " | Bygg {copies} exemplar totalt; per exemplar",
    "{parts} physical parts | {steps} steps": "{parts} fysiska delar | {steps} steg",
    "Parts inventory": "Dellista",
    "{parts} physical parts | {first}-{last} of {types} part/colour types":
        "{parts} fysiska delar | {first}-{last} av {types} del-/färgtyper",
    "Part {id}": "Del {id}",
    "Colour {code}": "Färg {code}",
    "All shown parts are new": "Alla visade delar är nya",
    "New parts: magenta edges": "Nya delar: magenta kantmarkering",
    "New-part marking unavailable": "Kantmarkering kunde inte visas",
    "New-part marking not visible in this view": "Kantmarkering syns inte i denna vy",
}

# Translate the authoritative NAME, not an assumed code/name association.
# Untranslated official names remain readable in English.
SV_COLOURS = {
    "Black": "Svart", "Blue": "Blå", "Green": "Grön", "Dark_Turquoise": "Mörk turkos",
    "Red": "Röd", "Dark_Pink": "Mörkrosa", "Brown": "Brun", "Light_Gray": "Ljusgrå",
    "Dark_Gray": "Mörkgrå", "Light_Blue": "Ljusblå", "Bright_Green": "Klargrön",
    "Light_Turquoise": "Ljus turkos", "Salmon": "Laxrosa", "Pink": "Rosa",
    "Yellow": "Gul", "White": "Vit", "Orange": "Orange", "Purple": "Lila",
    "Light_Green": "Ljusgrön", "Light_Yellow": "Ljusgul", "Tan": "Beige",
    "Light_Bluish_Gray": "Ljus blågrå", "Dark_Bluish_Gray": "Mörk blågrå",
    "Reddish_Brown": "Rödbrun", "Dark_Red": "Mörkröd", "Dark_Blue": "Mörkblå",
    "Dark_Green": "Mörkgrön", "Dark_Tan": "Mörkbeige", "Medium_Blue": "Mellanblå",
    "Medium_Green": "Mellangrön", "Lime": "Limegrön", "Magenta": "Magenta",
    "Trans_Clear": "Transparent klar", "Trans_Red": "Transparent röd",
    "Trans_Blue": "Transparent blå", "Trans_Dark_Blue": "Transparent mörkblå",
    "Trans_Light_Blue": "Transparent ljusblå", "Trans_Green": "Transparent grön",
    "Trans_Yellow": "Transparent gul", "Metallic_Silver": "Metalliskt silver",
    "Metallic_Gold": "Metalliskt guld", "Pearl_Gold": "Pärlemorguld",
    "Pearl_Light_Gray": "Pärlemor ljusgrå",
}

def translator(language=DEFAULT_LANGUAGE):
    if language not in ("sv","en"):
        raise ValueError("unsupported internal PDF language")
    def translate(key,**values):
        return (SV[key] if language=="sv" else key).format(**values)
    return translate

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
        readable=SV_COLOURS.get(name,name.replace("_"," ")) if language=="sv" else name.replace("_"," ")
        return f"{readable} ({code})"
    return translator(language)("Colour {code}",code=code)

def part_identifier(name):
    """LDraw identifier without .dat, not a claimed LEGO Design/Element ID."""
    return name[:-4] if name.lower().endswith(".dat") else name

def item_lines(name,code,qty,mount,names,language,width):
    """At most three colour lines, then complete part identity. No truncation."""
    tr=translator(language)
    if mount is not None:
        return wrap_label(f"{qty}x | "+tr("Subassembly {id}",id=mount),width)
    colour=colour_label(code,names,language)
    lines=wrap_label(f"{qty}x | {colour}",width)
    # Exceptional palette names must not overflow a fixed inventory row.
    # Preserve the numeric identity if a name cannot fit the allocated area.
    if len(lines)>3:
        lines=wrap_label(f"{qty}x | "+tr("Colour {code}",code=code),width)
    return lines+wrap_label(tr("Part {id}",id=part_identifier(name)),width)
