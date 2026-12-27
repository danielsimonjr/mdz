"""Generate shared archive-reader test cases in the specified temporary directory."""
from pathlib import Path
import json
import sys
import zipfile


def generate(root: Path) -> None:
    root.mkdir(parents=True, exist_ok=True)
    body = "## Hello, 世界\n".encode()
    path = "pages/intro.md"
    invalid_paths = {
        "bad-char": "pages/intro?.md",
        "control": "pages/intro\u0085.md",
        "trailing-dot": "pages./intro.md",
        "trailing-space": "pages /intro.md",
        "long-path": "a" * 253 + ".md",
    }
    for case in (*invalid_paths, "unknown-version", "bad-version", "no-entry", "canonical", "legacy", "ambiguous", "unsafe", "missing", "oversize",
                 "invalid-utf8", "no-version", "wrong-type", "default"):
        manifest = {
            "document": {"title": "Sample"},
            "content": {"entry_point": path},
        }
        if case not in ("legacy", "no-version"):
            manifest["mdz_version"] = 2 if case == "wrong-type" else "2.0.0"
        if case in ("legacy", "ambiguous"):
            manifest["mdx_version"] = "1.1.0"
        if case == "unsafe":
            manifest["content"]["entry_point"] = "../intro.md"
        if case in invalid_paths:
            manifest["content"]["entry_point"] = invalid_paths[case]
        if case == "unknown-version":
            manifest["mdz_version"] = "3.0.0"
        if case == "bad-version":
            manifest["mdz_version"] = "2.0.00"
        if case == "default":
            manifest["mdz_version"] = "1.1.0"
        if case in ("default", "no-entry"):
            manifest["content"] = {}
        with zipfile.ZipFile(root / f"{case}.mdz", "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("manifest.json", json.dumps(manifest))
            if case == "missing":
                continue
            data = body
            if case == "oversize":
                data = b"x" * (16 * 1024 * 1024 + 1)
            if case == "invalid-utf8":
                data = b"\xff"
            archive.writestr(manifest["content"].get("entry_point", "document.md"), data)


if __name__ == "__main__":
    generate(Path(sys.argv[1]))
