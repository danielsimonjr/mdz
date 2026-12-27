"""Build a local LaTeX source tarball and print metadata for manual arXiv review."""
import argparse
import io
import json
from pathlib import Path
import subprocess
import tarfile
import zipfile

from integrations.overleaf.project import read_project


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        doc, files = read_project(args.source)
        metadata = {
            "title": doc["title"],
            "authors": [author["name"] for author in doc.get("authors", [])],
            "abstract": doc.get("abstract", doc.get("description", "")),
            "license": doc.get("license"),
            "files": sorted(files),
        }
        with tarfile.open(args.output, "x:gz") as archive:
            for name, data in files.items():
                member = tarfile.TarInfo(name)
                member.size = len(data)
                archive.addfile(member, io.BytesIO(data))
        print(json.dumps(metadata, ensure_ascii=False, indent=2))
    except (OSError, ValueError, KeyError, zipfile.BadZipFile, subprocess.SubprocessError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
