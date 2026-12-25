#!/usr/bin/env python3
"""Regenerate the app's icon font from Font Awesome Free.

    python3 scripts/make-icon-font.py /path/to/fa-solid-900.ttf

The codepoints are read from ICON_GLYPHS in App.tsx, so the font can never drift from what the app
actually asks for. The output goes to both places it is needed:

  assets/fonts/airlipa-fa7.ttf                    iOS (Xcode copies it into the app bundle)
  android/app/src/main/assets/fonts/...           Android (React Native resolves fontFamily here)

Font Awesome's npm package ships `.woff2` only, which neither platform can load, so pass a `.ttf`.
To obtain one from the published package (7.3.1 is the version in use):

    npm pack @fortawesome/fontawesome-free@7.3.1
    tar -xzf fontawesome-free-7.3.1.tgz
    python3 -c "from fontTools.ttLib import TTFont; \\
      TTFont('package/webfonts/fa-solid-900.woff2').save('/tmp/fa-solid-900.ttf')"    # needs brotli

Requires fontTools (`python3 -m pip install fonttools brotli`) plus pyftsubset on PATH.
"""

import re
import shutil
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SOURCE_OF_TRUTH = REPO / "App.tsx"
FAMILY = "AirlipaFA7"  # must match ICON_FONT in App.tsx
TARGETS = [
    REPO / "assets" / "fonts" / "airlipa-fa7.ttf",
    REPO / "android" / "app" / "src" / "main" / "assets" / "fonts" / "airlipa-fa7.ttf",
]


def codepoints() -> list[str]:
    text = SOURCE_OF_TRUTH.read_text(encoding="utf-8")
    block = text.split("export const ICON_GLYPHS", 1)[1]
    found = re.findall(r"'\\\\u([0-9A-Fa-f]{4})'", block) or re.findall(r"'\\u([0-9A-Fa-f]{4})'", block)
    if len(found) < 5:
        raise SystemExit(f"read only {len(found)} codepoints from App.tsx - the table moved?")
    return sorted(set(found), key=lambda cp: int(cp, 16))


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    source = Path(sys.argv[1])
    if not source.is_file():
        raise SystemExit(f"no such font: {source}")
    cps = codepoints()
    print(f"{len(cps)} codepoints from App.tsx: {' '.join(cps)}")

    out = TARGETS[0]
    out.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            "pyftsubset",
            str(source),
            f"--unicodes={','.join('U+' + cp.upper() for cp in cps)}",
            "--layout-features=",
            "--no-hinting",
            "--desubroutinize",
            "--drop-tables+=DSIG",
            f"--output-file={out}",
        ],
        check=True,
    )

    # Rename so the subset cannot be confused with a Font Awesome installed by something else, and
    # so Android's file-name lookup and iOS's family lookup point at the same face.
    from fontTools.ttLib import TTFont

    font = TTFont(out)
    description = (
        "Subset of Font Awesome Free 7.3.1 (https://fontawesome.com) - "
        "icons CC BY 4.0, font software SIL OFL 1.1."
    )
    replacements = {1: FAMILY, 4: FAMILY, 6: FAMILY, 0: description, 13: "https://fontawesome.com/license/free"}
    name_table = font["name"]
    for record in list(name_table.names):
        value = replacements.get(record.nameID)
        if value is not None:
            name_table.setName(value, record.nameID, record.platformID, record.platEncID, record.langID)
    font.save(out)

    for target in TARGETS[1:]:
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(out, target)

    size = out.stat().st_size
    print(f"wrote {out.relative_to(REPO)} and {len(TARGETS) - 1} copy/copies ({size:,} bytes)")
    print("the whole fa-solid-900.ttf is ~327 KB; if this number is near that, the subset failed")


if __name__ == "__main__":
    main()
