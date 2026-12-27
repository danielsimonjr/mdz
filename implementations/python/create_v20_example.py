#!/usr/bin/env python3
"""Generates `examples/v2/comprehensive.mdz` — a v2.0 document that
exercises every one of the ten new sections in
`spec/MDZ_FORMAT_SPECIFICATION_v2.0.md`.

Run:
    python implementations/python/create_v20_example.py

Output:
    examples/v2/comprehensive.mdz

Design: this is the *reference* v2.0 example. Every other per-feature
example under `examples/v2/` isolates a single feature; this one shows
them all interacting so we can round-trip parse and validate the
full surface in one go.
"""

from __future__ import annotations

import hashlib
import io
import json
import sys
import zipfile
from pathlib import Path

if sys.platform == "win32" and hasattr(sys.stdout, "buffer"):
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def sha256_hash(data: bytes) -> str:
    return f"sha256:{hashlib.sha256(data).hexdigest()}"


def fixture_jcs(value: dict) -> bytes:
    """JCS for this example's ASCII keys and exact integer values (§9.6)."""
    def check(item: object) -> None:
        if isinstance(item, dict):
            for key, child in item.items():
                if not key.isascii():
                    raise ValueError("Non-ASCII keys need a UTF-16 key sorter")
                check(child)
        elif isinstance(item, list):
            for child in item:
                check(child)
        elif isinstance(item, float) or isinstance(item, int) and abs(item) >= 2**53:
            raise ValueError("Use an RFC 8785 number serializer for this value")

    check(value)
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def sig_chain_prev_hash_v2(previous: dict) -> str:
    """Link two signature entries using the four string fields in §16.3.1."""
    fields = {
        "algorithm": previous.get("algorithm", ""),
        "signature": previous.get("signature", ""),
        "signer_did": previous.get("signer", {}).get("did", ""),
        "timestamp": previous.get("timestamp", ""),
    }
    return sha256_hash(b"mdz-sig-chain-v2|" + fixture_jcs(fields))


# ---------------------------------------------------------------------------
# Asset payloads (tiny inline fixtures)
# ---------------------------------------------------------------------------

# Tiny 1x1 PNG (base64-free; raw bytes)
PNG_1x1 = bytes.fromhex(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489"
    "0000000d4944415408d76310e9e8f80f0003fc02241e715c230000000049454e44ae426082"
)
PNG_2x2 = bytes.fromhex(
    "89504e470d0a1a0a0000000d494844520000000200000002080600000072b60d24"
    "000000144944415408d76314e9e8f8cfc0c0c0c0c40005001ff4022770696ab40000000049454e44ae426082"
)

# Tiny CSV
CSV_SAMPLE = b"year,value\n2024,10\n2025,15\n2026,22\n"

# Cached output image for the cell (reuse the PNG)
CELL_OUTPUT_PNG = PNG_1x1


# ---------------------------------------------------------------------------
# Markdown content (per locale)
# ---------------------------------------------------------------------------

MD_DEFAULT_EN = """\
# Comprehensive v2.0 Demo

{:.center}
This document exercises every major v2.0 feature. See the manifest for
the machine-readable metadata backing each section.

# Overview

This fictional API returns annual measurements and a teal status indicator.
The archive includes a sample response and cached output for offline use.
The two signatures illustrate chain linking only. Their values are placeholders.

# Authentication

These public, read-only endpoints require no credentials.

# Endpoints

| Method | Route | Response |
| --- | --- | --- |
| GET | `/measurements` | Yearly measurements in CSV format |
| GET | `/status` | A teal PNG when data is available |

# Errors

Unknown routes return HTTP 404. Unavailable data returns HTTP 503.

# Examples

## Section 1 — Transclusion

::include[path="legal-boilerplate.md"]

## Section 2 — Computational Cell

::cell{language="python" kernel="python3" execution_count=1}
```python
import csv
from IPython.display import Image, display
with open("assets/data/measurements.csv", encoding="utf-8") as measurements:
    print("total =", sum(int(row["value"]) for row in csv.DictReader(measurements)))
display(Image(filename="assets/images/cell-fig.png"))
```

::output{type="text"}
```text
total = 47
```

::output{type="image" mime="image/png" src="assets/images/cell-fig.png"}

## Section 3 — Responsive Figure

![Teal status indicator](assets/images/cell-fig.png)

The manifest declares a high-density `@2x` variant for this status indicator.

## Section 4 — Data with Schema

::data[Measurements]{src="assets/data/measurements.csv" type="table" has-header}

## Section 5 — Accessibility Notes

See `document.accessibility` for a summary, reading level and feature list.

## Section 6 — Derived From

This document is forked from an upstream reference. See
`document.derived_from[]` in the manifest for the full provenance chain.
"""

MD_LEGAL_BOILERPLATE = """\
{:.center}
*This document is released under CC-BY-4.0. All embedded assets carry
the same license unless otherwise noted.*
"""

MD_ES = """\
# Demostración Integral v2.0

Este documento ejercita todas las funciones principales de v2.0. Consulte
el manifiesto para los metadatos legibles por máquina que respaldan cada
sección.

## Secciones
- Transclusión
- Celda Computacional
- Figura Responsive
- Datos con Esquema
- Accesibilidad
- Derivación
"""

MD_JA = """\
# v2.0 総合デモ

この文書は v2.0 のすべての主要機能を実証します。各セクションを裏付ける
機械可読メタデータについてはマニフェストを参照してください。

## セクション
- トランスクルージョン
- 計算セル
- レスポンシブ図
- スキーマ付きデータ
- アクセシビリティ
- 派生元
"""

# A shorter variant for "executive summary" audience
MD_VARIANT_SHORT = """\
# Demo v2.0 — Executive Summary

This archive demonstrates MDZ v2.0's ten new capabilities in a single
document. For the full walkthrough, switch to the default variant.
"""


# ---------------------------------------------------------------------------
# Manifest assembly
# ---------------------------------------------------------------------------


def build_manifest(now: str, doc_id: str, content_id: str) -> dict:
    csv_hash = sha256_hash(CSV_SAMPLE)
    cell_hash = sha256_hash(CELL_OUTPUT_PNG)

    manifest = {
        "$schema": "https://mdz-format.org/schemas/manifest-v2.schema.json",
        "mdz_version": "2.0.0",

        "document": {
            "id": doc_id,
            # §9.4 — content-addressed identifier of the document body.
            # This is the hash of the primary entry_point file contents, so
            # any byte-level change to document.md yields a new content_id.
            "content_id": content_id,
            "title": "Comprehensive v2.0 Demo",
            "subtitle": "One archive exercising all ten new v2.0 sections",
            "description": (
                "Reference example that exercises every new section of the MDZ v2.0 "
                "specification in a single archive — i18n, content-addressing, cells, "
                "transclusion, profile, accessibility, provenance, multi-sig, variants."
            ),
            "authors": [
                {"name": "MDZ Format Authors", "url": "https://mdz-format.org/"}
            ],
            "created": now,
            "modified": now,
            "version": "1.0.0",
            "language": "en-US",
            "license": {"type": "CC-BY-4.0", "url": "https://creativecommons.org/licenses/by/4.0/"},
            "keywords": ["mdz", "v2.0", "reference", "demo"],
            "category": "specification-example",

            # §13
            "profile": "https://mdz-format.org/profiles/api-reference/v1",

            # §15
            "derived_from": [
                {
                    "id": "urn:mdz:doc:upstream-reference",
                    "version": "1.1.0",
                    "relation": "derivative-work",
                    "notes": "Built on the v1.1 example-document.mdz as a structural base.",
                }
            ],

            # §14
            "accessibility": {
                "summary": (
                    "The image has alt text and a long description. "
                    "The computational cell has cached "
                    "text + image output so re-execution is optional."
                ),
                "reading_level": "grade-11",
                "content_warnings": [],
                "features": [
                    "long-description",
                    "structural-navigation",
                ],
                "hazards": ["none"],
            },
        },

        "content": {
            "entry_point": "document.md",
            "encoding": "UTF-8",
            "markdown_variant": "CommonMark",
            "markdown_version": "0.31",
            "extensions": [
                "tables",
                "footnotes",
                "task-lists",
                "math",
                "attributes",
                "alignment",
                "include",
                "cell",
                "locales",
                "variants",
            ],

            # §8
            "locales": {
                "default": "en-US",
                "available": [
                    {"tag": "en-US", "entry_point": "document.md", "title": "Comprehensive v2.0 Demo"},
                    {"tag": "es-ES", "entry_point": "locales/es/document.md", "title": "Demostración Integral v2.0"},
                    {"tag": "ja-JP", "entry_point": "locales/ja/document.md", "title": "v2.0 総合デモ"},
                ],
                "fallback": ["en-US"],
            },

            # §17
            "variants": [
                {
                    "id": "default",
                    "entry_point": "document.md",
                    "audience": "general",
                },
                {
                    "id": "short",
                    "entry_point": "variants/short/document.md",
                    "audience": "executive-summary",
                    "title": "Demo v2.0 — Executive Summary",
                },
            ],

            # §12
            "includes": [
                {
                    "id": "legal-boilerplate",
                    "target": "legal-boilerplate.md",
                    "trusted": True,
                }
            ],
        },

        "assets": {
            "images": [
                {
                    "path": "assets/images/cell-fig.png",
                    "mime_type": "image/png",
                    "size_bytes": len(CELL_OUTPUT_PNG),
                    "content_hash": cell_hash,
                    "width": 1,
                    "height": 1,
                    "alt_text": "Teal status indicator",
                    # §14.3
                    "accessibility": {
                        "long_description": (
                            "A solid teal square indicates that data is available."
                        )
                    },
                    # §17.2
                    "variants": [
                        {
                            "path": "assets/images/cell-fig@2x.png",
                            "mime_type": "image/png",
                            "density": "2x",
                            "width": 2,
                            "height": 2,
                            "size_bytes": len(PNG_2x2),
                            "content_hash": sha256_hash(PNG_2x2),
                        },
                    ],
                    # §8.3 — per-asset locale alternatives. The English
                    # alt-text lives on the parent entry; translations live
                    # here. A reader honoring the user's locale preference
                    # should prefer the localized alt-text when available.
                    "locales": [
                        {
                            "tag": "es-ES",
                            "path": "assets/images/cell-fig.png",
                            "alt_text": "Indicador de estado verde azulado",
                        },
                        {
                            "tag": "ja-JP",
                            "path": "assets/images/cell-fig.png",
                            "alt_text": "青緑色のステータス表示",
                        },
                    ],
                }
            ],
            "data": [
                {
                    "path": "assets/data/measurements.csv",
                    "mime_type": "text/csv",
                    "size_bytes": len(CSV_SAMPLE),
                    "content_hash": csv_hash,
                    "rows": 3,
                    "columns": 2,
                    "has_header": True,
                    "encoding": "UTF-8",
                }
            ],
        },

        # §11
        "interactivity": {
            "kernels": [
                {
                    "id": "python3",
                    "language": "python",
                    "version": "3.11",
                    "requirements": ["ipython>=8"],
                }
            ],
            "fallback_behavior": "show-cached-output",
        },

        "history": {
            "enabled": True,
            "versions_file": "history/versions.json",
            "graph_file": "history/graph.json",
        },

        # §16
        "security": {
            "integrity": {"algorithm": "sha256"},
            "signatures": [
                {
                    "role": "author",
                    "signer": {
                        "name": "MDZ Format Authors",
                        "did": "did:web:mdz-format.org",
                    },
                    "algorithm": "Ed25519",
                    "scope": "manifest-only",
                    "canonicalization": "jcs",
                    "timestamp": now,
                    "signature": "ZXhhbXBsZS1zaWduYXR1cmUtcGxhY2Vob2xkZXItbm90LXZlcmlmaWFibGU=",
                },
                # §16.3 chain demo: the reviewer signature must carry a
                # prev_signature pointing at the hash of the author entry
                # above. Insertion or reordering between the two would
                # break chain verification even if each individual
                # signature remained cryptographically valid.
                {
                    "role": "reviewer",
                    "signer": {
                        "name": "Reviewer Example",
                        "did": "did:web:reviewer.example.org",
                    },
                    "algorithm": "Ed25519",
                    "scope": "manifest-only",
                    "canonicalization": "jcs",
                    "timestamp": now,
                    "signature": "cmV2aWV3ZXItc2lnbmF0dXJlLXBsYWNlaG9sZGVyLWRlbW8tb25seQ==",
                },
            ],
            "permissions": {
                "allow_external_links": True,
                "allow_external_images": False,
                "allow_external_includes": False,
                "allow_scripts": False,
                "allow_kernels": False,
            },
        },
    }
    signatures = manifest["security"]["signatures"]
    signatures[1]["prev_signature"] = sig_chain_prev_hash_v2(signatures[0])
    # Serialize the complete manifest, including the chain, before adding its digest.
    manifest["security"]["integrity"]["manifest_checksum"] = sha256_hash(fixture_jcs(manifest))
    return manifest


# ---------------------------------------------------------------------------
# Archive assembly — respects §10 normative ordering
# ---------------------------------------------------------------------------

def main(out: Path | None = None) -> None:
    # Keep the reference fixture stable across builds.
    now = "2026-04-24T05:53:45Z"
    doc_id = "225ac1a2-5f8d-4384-b3d9-ff56b79e15b4"
    # Content-addressed identifier = hash of the primary entry_point body.
    # Computed before manifest assembly so it can be embedded in the manifest.
    content_id = sha256_hash(MD_DEFAULT_EN.encode("utf-8"))
    manifest = build_manifest(now, doc_id, content_id)

    # Build versions/graph for §15 demo
    versions = {
        "schema_version": "1.0.0",
        "current_version": "1.0.0",
        "versions": [
            {
                "version": "1.0.0",
                "timestamp": now,
                "author": {"name": "MDZ Format Authors"},
                "message": "Initial v2.0 reference example",
                "snapshot": {"type": "full", "path": "history/snapshots/v1.0.0.md"},
                "parent_versions": [],  # v2.0 multi-parent form, empty for initial
            }
        ],
    }
    graph = {
        "schema_version": "1.0.0",
        "nodes": [{"id": "v1.0.0", "version": "1.0.0", "timestamp": now}],
        "edges": [],
    }

    # Entries in v2.0 normative order (§10.2):
    #   manifest → entry points (all locales + variants) → styles → data → media by size
    manifest_bytes = json.dumps(manifest, indent=2, ensure_ascii=False).encode("utf-8")

    ordered: list[tuple[str, bytes]] = [
        ("manifest.json", manifest_bytes),
        # Primary + all locale + variant entry points
        ("document.md", MD_DEFAULT_EN.encode("utf-8")),
        ("locales/es/document.md", MD_ES.encode("utf-8")),
        ("locales/ja/document.md", MD_JA.encode("utf-8")),
        ("variants/short/document.md", MD_VARIANT_SHORT.encode("utf-8")),
        # Transclusion target
        ("legal-boilerplate.md", MD_LEGAL_BOILERPLATE.encode("utf-8")),
        # Text-like data next
        ("assets/data/measurements.csv", CSV_SAMPLE),
        # Media in increasing size order, breaking ties by path.
        # Content-addressed alias (§9.2) — byte-identical to the path above
        (f"assets/by-hash/sha256/{hashlib.sha256(CELL_OUTPUT_PNG).hexdigest()}.png", CELL_OUTPUT_PNG),
        ("assets/images/cell-fig.png", CELL_OUTPUT_PNG),
        ("assets/images/cell-fig@2x.png", PNG_2x2),
        # History
        ("history/versions.json", json.dumps(versions, indent=2).encode("utf-8")),
        ("history/graph.json", json.dumps(graph, indent=2).encode("utf-8")),
        ("history/snapshots/v1.0.0.md", MD_DEFAULT_EN.encode("utf-8")),
    ]

    out = out or Path(__file__).resolve().parents[2] / "examples" / "v2" / "comprehensive.mdz"
    out.parent.mkdir(parents=True, exist_ok=True)

    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as mdz:
        for path, data in ordered:
            info = zipfile.ZipInfo(path)
            info.compress_type = zipfile.ZIP_DEFLATED
            mdz.writestr(info, data)

    # Sanity-print structure
    print(f"Wrote: {out}")
    print(f"Size:  {out.stat().st_size} bytes")
    with zipfile.ZipFile(out, "r") as mdz:
        print(f"Entries ({len(mdz.namelist())}):")
        for name in mdz.namelist():
            info = mdz.getinfo(name)
            print(f"  {info.file_size:>8}  {name}")


if __name__ == "__main__":
    main()
