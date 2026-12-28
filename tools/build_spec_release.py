"""Build and verify the offline MDZ v2.0 specification review kit."""
from __future__ import annotations

import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
from zipfile import ZIP_STORED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
SPEC = "spec/MDZ_FORMAT_SPECIFICATION_v2.0.md"
NOTES = "spec/RELEASE-v2.0.md"
# This builder deliberately produces a review candidate, never a final tag.
VERSION = "2.0.0-rc.1"
FILES = (
    "LICENSE", SPEC, NOTES, "spec/README.md", "spec/errata.md",
    "spec/annotations.md", "spec/compatibility.md",
    "spec/MDZ_FORMAT_SPECIFICATION.md", "spec/MDZ_FORMAT_SPECIFICATION_v1.1.md",
    "spec/manifest.schema.json", "spec/manifest-v2.schema.json", "spec/profile.schema.json",
    "spec/mathts-workbook-v1.schema.json", "spec/profiles/*.md", "examples/v2/mathts-workbook.mdz",
    "spec/integrity-vectors.json", "spec/profiles/*.json", "spec/grammar/README.md",
    "spec/grammar/mdz-directives.abnf", "spec/grammar/mdz-directives.lark",
    "spec/directives/*.md", "spec/extensions/*.md", "spec/package.json", "spec/*.js", "spec/*.d.ts",
    "examples/example-document.mdz", "examples/technical-doc.mdz",
    "examples/alignment-basic.mdz", "examples/alignment-complex.mdz",
    "examples/alignment-directives.mdz", "examples/v2/comprehensive.mdz", "examples/v2/parser-fixtures/**/*.md",
    "examples/scientific-paper/README.md", "examples/scientific-paper/source/document.md",
    "examples/scientific-paper/source/*.json", "examples/scientific-paper/source/assets/data/series.csv",
    "docs/SUPPORT_MATRIX.md", "docs/governance/RFC_PROCESS.md", "docs/governance/RELEASE_ENGINEERING.md",
    "docs/rfcs/*.md", "docs/security/*.md", "docs/decisions/content-addressing-evolution.md",
    "bindings/README.md", "bindings/rust/README.md", "tests/accessibility/README.md",
    "tests/v2.0/test_spec_examples.py", "tests/v2.0/validation.test.ts", "tests/conformance/README.md",
    "tests/conformance/**/*.md", "tests/conformance/**/*.json", "tests/conformance/**/*.patch",
)


def checksum(data: bytes, filename: str) -> str:
    return f"{sha256(data).hexdigest()}  {filename}\n"


def prose_for_links(text: str) -> str:
    """Skip code examples, including examples that contain shorter fences."""
    prose = []
    fence = ""
    for line in text.splitlines():
        marker = re.match(r"^ {0,3}(`{3,}|~{3,})(.*)$", line)
        if fence:
            # A closing fence must use the same character at least as many times.
            if marker and marker[1].startswith(fence) and not marker[2].strip(" \t"):
                fence = ""
        elif marker and (marker[1][0] == "~" or "`" not in marker[2]):
            fence = marker[1]
        else:
            prose.append(re.sub(r"`[^`\n]*`", "", line))
    return "\n".join(prose)


def collect() -> dict[str, bytes]:
    entries = {}
    for pattern in FILES:
        matches = sorted(ROOT.glob(pattern))
        if not matches:
            raise FileNotFoundError(pattern)
        for path in matches:
            name = path.relative_to(ROOT).as_posix()
            if path.is_symlink() or not path.resolve().is_relative_to(ROOT) or not path.is_file():
                raise ValueError(f"Unexpected release input: {name}")
            entries[name] = path.read_bytes()

    for name in [SPEC, NOTES, "spec/profiles/mathts-workbook-v1.md"]:
        text = entries[name].decode("utf-8")
        if name in [SPEC, NOTES] and not re.search(r"(?i)2\.0\.0 (?:— )?release candidate 1\b", text):
            raise ValueError(f"Update candidate version in {name} and builder together")
        # Keep the normative text and review instructions navigable offline.
        prose = prose_for_links(text)
        for href in re.findall(r"\]\(([^)]+)\)", prose):
            if href.startswith(("https://", "#")):
                continue
            target = (ROOT / name).parent.joinpath(href.split("#")[0]).resolve().relative_to(ROOT).as_posix()
            if target not in entries and not any(k.startswith(target + "/") for k in entries):
                raise ValueError(f"{name} links to missing release input {target}")

    for name, data in entries.items():
        if name.endswith(".json") and name.startswith("spec/"):
            json.loads(data)
    entries["SHA256SUMS"] = "".join(checksum(entries[k], k) for k in sorted(entries)).encode()
    return entries


def build(output: Path) -> Path:
    entries = collect()
    output.mkdir(parents=True, exist_ok=True)
    bundle = output / f"mdz-spec-{VERSION}.zip"
    # STORE and fixed metadata avoid drift across time zones and zlib versions.
    with ZipFile(bundle, "w", ZIP_STORED) as archive:
        for name, data in sorted(entries.items()):
            entry = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, data)

    with ZipFile(bundle) as archive:
        if archive.namelist() != sorted(entries) or archive.testzip():
            raise ValueError("Unexpected ZIP contents")
        for name, data in entries.items():
            if archive.read(name) != data:
                raise ValueError(f"Read-back mismatch in {name}")
    digest = checksum(bundle.read_bytes(), bundle.name)
    bundle.with_suffix(".zip.sha256").write_bytes(digest.encode())
    print(digest, end="")
    return bundle


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path, help="Directory for the ZIP and its SHA-256 sidecar")
    build(parser.parse_args().output)
