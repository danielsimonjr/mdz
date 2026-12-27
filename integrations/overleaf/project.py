"""Offline interchange between MDZ and single-file Overleaf LaTeX projects."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import uuid
import zipfile

FILTER = Path(__file__).resolve().parents[1] / "pandoc/mdz-filter.lua"
IMAGE = re.compile(r"[a-zA-Z0-9_./-]+\.(png|jpe?g|pdf)", re.I)


def pandoc(source, *args):
    return subprocess.run(["pandoc", "--sandbox", *args], input=source,
                          stdout=subprocess.PIPE, check=True, timeout=120).stdout


def figures(node):
    if isinstance(node, dict):
        if node.get("t") == "Image":
            yield node["c"][2][0]
        for item in node.values():
            yield from figures(item)
    elif isinstance(node, list):
        for item in node:
            yield from figures(item)


def read_figures(archive, ast):
    files = {}
    for name in sorted(set(figures(ast))):
        path = PurePosixPath(name)
        if (not IMAGE.fullmatch(name) or path.is_absolute() or ".." in path.parts
                or str(path) != name or len(name) > 255
                or any(p.startswith(".") or p.endswith(".") for p in path.parts)):
            raise ValueError(f"Expected relative PNG, JPEG or PDF figure path: {name}")
        files[name] = archive.read(name)
    return files


def read_project(path):
    with zipfile.ZipFile(path) as archive:
        if len(set(archive.namelist())) != len(archive.namelist()):
            raise ValueError("Duplicate project filenames")
        manifest = json.loads(archive.read("manifest.json"))
        if "mdz_version" in manifest and "mdx_version" in manifest:
            raise ValueError("Duplicate version fields: mdz_version and mdx_version")
        if not manifest.get("mdz_version", manifest.get("mdx_version")):
            raise ValueError("Missing mdz_version")
        doc = manifest["document"]
        markdown = archive.read(manifest["content"]["entry_point"])
        ast = json.loads(pandoc(markdown, "-f", "markdown-raw_tex-raw_html-yaml_metadata_block",
                               "-t", "json", f"--lua-filter={FILTER}"))
        ast["meta"] = {"title": {"t": "MetaString", "c": doc["title"]}}
        if doc.get("authors"):
            ast["meta"]["author"] = {"t": "MetaList", "c": [
                {"t": "MetaString", "c": author["name"]} for author in doc["authors"]
            ]}
        files = read_figures(archive, ast)
        files["main.tex"] = pandoc(json.dumps(ast).encode(), "-f", "json", "-t", "latex",
                                   "--standalone")
        return doc, files


def metadata_text(field):
    """Read plain author and title text from Pandoc inline metadata."""
    if field.get("t") == "MetaString":
        return field["c"]
    if field.get("t") != "MetaInlines":
        return ""
    return "".join(item["c"] if item["t"] == "Str" else " "
                   for item in field["c"]).strip()


def import_project(path, main, title):
    with zipfile.ZipFile(path) as archive:
        if len(set(archive.namelist())) != len(archive.namelist()):
            raise ValueError("Duplicate project filenames")
        source = archive.read(main)
        if re.search(rb"\\(?:input|include|subfile)\b", source):
            raise ValueError("Flatten included TeX files before import")
        ast = json.loads(pandoc(source, "-f", "latex", "-t", "json"))
        files = read_figures(archive, ast)
    # An imported figure can already be under a reserved MDZ prefix.
    def order(name):
        if name.startswith("styles/"):
            return (0, 0, name)
        if name.startswith(("assets/data/", "assets/fonts/")):
            return (1, 0, name)
        return (2, len(files[name]), name)

    files = {name: files[name] for name in sorted(files, key=order)}
    markdown = pandoc(json.dumps(ast).encode(), "-f", "json", "-t", "markdown", "--wrap=none")
    if not markdown.strip():
        raise ValueError("Empty document after LaTeX conversion")
    title = title or metadata_text(ast["meta"].get("title", {})) or path.stem
    authors = ast["meta"].get("author", {})
    names = [metadata_text(item) for item in
             (authors["c"] if authors.get("t") == "MetaList" else [authors])]
    now = datetime.now(timezone.utc).isoformat()
    manifest = {
        "mdz_version": "2.0.0",
        "document": {"id": str(uuid.uuid4()), "title": title, "created": now, "modified": now},
        "content": {"entry_point": "document.md", "encoding": "UTF-8"},
        "assets": {"images": [
            {"path": name, "size_bytes": len(data),
             "content_hash": "sha256:" + hashlib.sha256(data).hexdigest()}
            for name, data in files.items()
        ]},
        "custom": {"import_source": {"kind": "overleaf", "path": main}},
    }
    manifest["document"]["content_id"] = "sha256:" + hashlib.sha256(markdown).hexdigest()
    if any(names):
        manifest["document"]["authors"] = [{"name": name} for name in names if name]
    return {"manifest.json": json.dumps(manifest, indent=2).encode(),
            "document.md": markdown, **files}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for command in ("import", "export"):
        sub = commands.add_parser(command)
        sub.add_argument("source", type=Path)
        sub.add_argument("output", type=Path)
        if command == "import":
            sub.add_argument("--main", default="main.tex")
            sub.add_argument("--title")
    args = parser.parse_args()
    try:
        if args.command == "import":
            files = import_project(args.source, args.main, args.title)
        else:
            _, files = read_project(args.source)
        with zipfile.ZipFile(args.output, "x", zipfile.ZIP_DEFLATED) as archive:
            for name, data in files.items():
                archive.writestr(name, data)
    except (OSError, ValueError, KeyError, zipfile.BadZipFile, subprocess.SubprocessError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
