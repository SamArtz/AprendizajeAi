"""Audita los ZIP de ingestión sin llamar a AWS. Requiere Python 3."""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import re
from zipfile import ZipFile

DEFAULT_DIRECTORY = Path(__file__).resolve().parents[1] / "datos-piloto"
# Umbral para revisión manual. Los bytes no equivalen a tokens.
LARGE_FRAGMENT_BYTES = 16_000
SECTION = re.compile(r"(?:LIBRO|T[IÍ]TULO|CAP[IÍ]TULO|SECCI[OÓ]N)\s+[A-ZIVX0-9 ]+", re.I)


def audit(path):
    issues = []
    groups = defaultdict(list)

    def flag(code, files, **details):
        issues.append({"tipo": code, "archivos": files, **details})

    with ZipFile(path) as archive:
        names = archive.namelist()
        texts = sorted({name for name in names if name.endswith(".txt")})
        metadata = {name for name in names if name.endswith(".metadata.json")}
        if not texts:
            flag("sin_textos", [])
        if len(names) != len(set(names)):
            flag("rutas_zip_repetidas", [])
        for name in sorted(metadata - {text + ".metadata.json" for text in texts}):
            flag("metadato_huerfano", [name])
        for name in texts:
            raw = archive.read(name)
            if len(raw) >= LARGE_FRAGMENT_BYTES:
                flag("fragmento_largo", [name], bytes=len(raw))
            try:
                text = raw.decode("utf-8-sig").strip()
                attributes = json.loads(archive.read(name + ".metadata.json"))["metadataAttributes"]
                document, article, pages = (attributes[key] for key in ("documento", "articulo", "paginas"))
                if not all(isinstance(value, str) and value.strip() for value in (document, article, pages)):
                    raise ValueError("documento, articulo y paginas deben ser cadenas no vacías")
                part = int(attributes.get("parte", 1))
                total = int(attributes.get("total_partes", 1))
                occurrence = int(attributes.get("ocurrencia_articulo", 1))
                if occurrence < 1:
                    raise ValueError("ocurrencia_articulo debe ser positiva")
            except (KeyError, TypeError, ValueError) as error:
                flag("par_invalido", [name], detalle=str(error))
                continue
            if not re.fullmatch(r"[1-9]\d*(?:,[1-9]\d*)*", pages):
                flag("paginas_invalidas", [name], paginas=pages)
            heading = re.match(rf"Artículo\s+{re.escape(article)}\.\s*", text, re.I)
            if not heading or not text[heading.end():].strip():
                flag("texto_o_encabezado_invalido", [name], articulo=article)
            if any(SECTION.fullmatch(line.strip()) for line in text.splitlines()[-12:]):
                flag("revisar_encabezados_finales", [name])
            groups[document, article, occurrence].append((name, part, total))

    occurrences = defaultdict(set)
    for (document, article, occurrence), fragments in sorted(groups.items()):
        occurrences[document, article].add(occurrence)
        parts = sorted(part for _, part, _ in fragments)
        totals = {total for _, _, total in fragments}
        if parts != list(range(1, len(fragments) + 1)) or totals != {len(fragments)}:
            flag("numero_repetido_o_partes_inconsistentes", [name for name, _, _ in fragments],
                 documento=document, articulo=article, ocurrencia=occurrence, partes=parts, totales=sorted(totals))
    for (document, article), values in sorted(occurrences.items()):
        if len(values) > 1:
            files = [name for occurrence in sorted(values) for name, _, _ in groups[document, article, occurrence]]
            flag("revisar_procedencia_articulo_repetido", files, documento=document, articulo=article)
    return {"zip": str(path), "textos": len(texts), "metadatos": len(metadata), "hallazgos": issues}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("zips", type=Path, nargs="*", help="Por defecto audita todos los ZIP de datos-piloto.")
    options = parser.parse_args()
    paths = options.zips or sorted(DEFAULT_DIRECTORY.glob("*.zip"))
    if not paths:
        parser.error("No se encontraron ZIP para auditar.")
    print(json.dumps([audit(path) for path in paths], ensure_ascii=True, indent=2))
