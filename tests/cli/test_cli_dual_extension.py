#!/usr/bin/env python3
"""Integration test that the CLI accepts both .mdz and .mdx archives.

The info command reads both versions of the manifest.
"""

from __future__ import annotations

import io
import tempfile
import json
import zipfile
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]

if sys.platform == "win32" and hasattr(sys.stdout, "buffer"):
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

# The CLI entry is TypeScript since the Bun migration, so it is spawned with
# `bun`, not `node`.
CLI_ENTRY = REPO_ROOT / "cli" / "src" / "index.ts"
SOURCE_MDZ = REPO_ROOT / "examples" / "example-document.mdz"


def _run_info(path: Path) -> tuple[int, str]:
    """Run `bun cli/src/index.ts info <path>` and return (code, combined_output)."""
    proc = subprocess.run(
        ["bun", str(CLI_ENTRY), "info", str(path)],
        capture_output=True,
        encoding="utf-8",
        errors="replace",
        cwd=str(REPO_ROOT),
    )
    return proc.returncode, (proc.stdout or "") + (proc.stderr or "")


def test_cli_info_accepts_legacy_mdx() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        legacy = Path(tmp) / "example.mdx"
        with zipfile.ZipFile(SOURCE_MDZ) as src, zipfile.ZipFile(legacy, "w") as dst:
            manifest = json.loads(src.read("manifest.json"))
            manifest["mdx_version"] = manifest.pop("mdz_version")
            for name in src.namelist():
                dst.writestr(name, json.dumps(manifest) if name == "manifest.json" else src.read(name))
        code, output = _run_info(legacy)
        assert code == 0, output
        assert "MDZ Document Information" in output
        assert manifest["mdx_version"] in output


def test_cli_info_accepts_mdz_extension() -> None:
    code, output = _run_info(SOURCE_MDZ)
    assert code == 0, output
    assert "Title:" in output


def test_cli_rejects_unknown_extension() -> None:
    """An extension other than .mdz/.mdx should trigger the CLI's help
    path, not silently try to read the file."""
    fake = REPO_ROOT / "examples" / "_test-not-an-archive.xyz"
    try:
        fake.write_bytes(b"not an archive")
        # Default action (no subcommand) with .xyz should print help.
        proc = subprocess.run(
            ["bun", str(CLI_ENTRY), str(fake)],
            capture_output=True,
            encoding="utf-8",
            errors="replace",
            cwd=str(REPO_ROOT),
        )
        combined = (proc.stdout or "") + (proc.stderr or "")
        # The help text mentions `Usage:` or `Commands:` — confirm we did
        # NOT try to parse the fake file as an archive.
        assert "manifest.json" not in combined, (
            "CLI silently tried to read a non-archive file; dual-extension "
            "branch should gate on .mdz/.mdx specifically."
        )
    finally:
        if fake.exists():
            fake.unlink()


TESTS = [
    test_cli_info_accepts_legacy_mdx,
    test_cli_info_accepts_mdz_extension,
    test_cli_rejects_unknown_extension,
]


def main() -> int:
    # Need the CLI's deps installed
    if not (REPO_ROOT / "cli" / "node_modules").exists():
        print("  [SKIP] cli/node_modules not found; run `cd cli && bun install`")
        return 0
    passed = 0
    failed: list[str] = []
    for t in TESTS:
        name = t.__name__
        try:
            t()
            print(f"  [PASS] {name}")
            passed += 1
        except AssertionError as e:
            print(f"  [FAIL] {name}: {e}")
            failed.append(name)
        except Exception as e:
            print(f"  [ERROR] {name}: {type(e).__name__}: {e}")
            failed.append(name)
    print()
    print(f"  Passed: {passed}/{len(TESTS)}")
    if failed:
        print(f"  Failed: {', '.join(failed)}")
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())
