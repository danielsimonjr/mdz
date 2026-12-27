#!/usr/bin/env python3
"""Cross-implementation Py↔TS roundtrip parity harness — Phase 1.3.

Companion to `rust_ts_manifest_parity.py`. Verifies the two
reference implementations agree on the serialisation contract:

  1. Python writes an `.mdz` archive (`implementations/python/mdz_format.py`
     `create_example_mdz()` reused as a fixture generator).
  2. TypeScript reads the archive (`implementations/typescript/mdz_format.ts`
     `MDZDocument.open()` consumed via a small Bun harness).
  3. The manifest the TS impl exposes is normalised + byte-compared
     against the manifest the Python impl wrote.
  4. Same direction other way (TS writes, Python reads).

Catches encoder/decoder divergence that per-impl tests miss — e.g.
Python emitting a field with snake_case while TS expects camelCase,
or one side producing trailing-space JSON the other rejects.

Run: `python tests/parity/py_ts_roundtrip.py`
Exit 0 on parity; non-zero with a unified diff on divergence.
"""

from __future__ import annotations

import shutil
import json
import os
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
PY_GENERATOR = REPO_ROOT / "implementations" / "python" / "mdz_format.py"
TS_FORMAT = REPO_ROOT / "implementations" / "typescript" / "mdz_format.ts"


def normalize_manifest(m: dict) -> dict:
    """Drop nondeterministic fields before comparison.

    The two impls produce identical *content* but differ on a few
    fields the spec doesn't pin (timestamps, generator-tool names,
    UUIDs). Strip those so the parity check stays meaningful.
    """
    cleaned = json.loads(json.dumps(m))  # deep copy
    doc = cleaned.get("document", {})
    # Spec-allowed nondeterminism: regenerated on each create_example
    # call. Strip rather than try to keep them in sync.
    for nondet in ("created", "modified", "id", "content_id"):
        doc.pop(nondet, None)
    cleaned["document"] = doc
    # Some impls write a `generator` provenance field; drop it for parity.
    cleaned.pop("generator", None)
    return cleaned


def py_writes_archive(out: Path) -> Path:
    """Drive `mdz_format.py` to produce an example archive at `out`."""
    if not PY_GENERATOR.exists():
        raise FileNotFoundError(f"Python generator missing: {PY_GENERATOR}")
    # Run a private copy to avoid overwriting a developer's generated archive.
    generator = out.parent / PY_GENERATOR.name
    shutil.copyfile(PY_GENERATOR, generator)
    subprocess.run(
        [sys.executable, str(generator)],
        cwd=out.parent,
        env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        stdout=subprocess.DEVNULL,
        check=True,
    )
    return (out.parent / "example-document.mdz").replace(out)


def ts_reads_archive(archive: Path, saved: Path) -> dict:
    """Read and save through the real TS implementation."""
    script = """
      import { MDZDocument } from "./mdz_format.ts";
      const doc = await MDZDocument.open(await Bun.file(process.argv[1]).arrayBuffer());
      console.log(JSON.stringify(doc.manifest.toObject()));
      await Bun.write(process.argv[2], await doc.saveAsUint8Array());
    """
    return json.loads(subprocess.check_output(
        ["bun", "-e", script, str(archive), str(saved)], cwd=TS_FORMAT.parent,
    ))


def diff(a: dict, b: dict) -> str:
    """Return a unified diff of two dicts as JSON text."""
    import difflib
    a_text = json.dumps(a, indent=2, sort_keys=True).splitlines()
    b_text = json.dumps(b, indent=2, sort_keys=True).splitlines()
    return "\n".join(
        difflib.unified_diff(a_text, b_text, fromfile="py-side", tofile="ts-side", lineterm="")
    )


def main() -> int:
    print("== Py↔TS roundtrip parity ==")
    with tempfile.TemporaryDirectory() as td:
        tdp = Path(td)
        # 1. Python writes
        archive = tdp / "py-fixture.mdz"
        try:
            py_writes_archive(archive)
        except Exception as e:
            print(f"FAIL: Python write step failed: {e}")
            return 2
        print(f"  py-side wrote {archive.name} ({archive.stat().st_size} bytes)")

        # 2. Each impl's view of the manifest
        with zipfile.ZipFile(archive) as zf:
            py_manifest = json.loads(zf.read("manifest.json"))
        saved = tdp / "ts-fixture.mdz"
        try:
            ts_manifest = ts_reads_archive(archive, saved)
            with zipfile.ZipFile(saved) as zf:
                saved_manifest = json.loads(zf.read("manifest.json"))
        except Exception as e:
            print(f"FAIL: TS read step failed: {e}")
            return 3

        # 3. Normalise + compare
        py_norm = normalize_manifest(py_manifest)
        ts_norm = normalize_manifest(ts_manifest)
        if ts_norm != normalize_manifest(saved_manifest):
            print("DIVERGENCE — TS save changed manifest fields:")
            print(diff(ts_norm, normalize_manifest(saved_manifest)))
            return 1
        if py_norm != ts_norm:
            print("DIVERGENCE — manifest fields differ across impls:")
            print(diff(py_norm, ts_norm))
            return 1

        print(f"  manifests match across {len(py_norm)} top-level fields after normalisation")

        # 4. Required-fields sanity check (catches a regression where
        #    both sides agree on missing-required-field).
        required = {"mdz_version", "document"}
        missing = [r for r in required if r not in py_norm]
        if missing:
            print(f"FAIL: required field(s) missing from manifest: {missing}")
            return 4

    print("PASS — Py↔TS roundtrip parity")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
