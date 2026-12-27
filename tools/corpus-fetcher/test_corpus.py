"""Offline integration tests with generated source archives and actual converters."""
import io
import json
import subprocess
import sys
import tarfile
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import fetch_arxiv as corpus

HERE = Path(__file__).resolve().parent
LICENSE = "https://creativecommons.org/licenses/by/4.0/"


class CorpusTest(unittest.TestCase):
    def test_atom_rights(self):
        feed = f'''<feed xmlns="http://www.w3.org/2005/Atom">
          <entry><id>https://arxiv.org/abs/2601.00001v1</id><rights>{LICENSE}</rights></entry>
          <entry><id>https://arxiv.org/abs/2601.00002v1</id></entry>
        </feed>'''
        with patch.object(corpus, "_rate_limited_get", return_value=feed.encode()):
            self.assertEqual([p.arxiv_id for p in corpus.search_papers("cs.LG", 2)], ["2601.00001v1"])

    def test_local_conversion_and_measurement(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "experiment.ipynb").write_text(json.dumps({
                "nbformat": 4, "nbformat_minor": 5,
                "metadata": {"kernelspec": {"name": "python3", "language": "python"}},
                "cells": [{"cell_type": "code", "source": "print(42)", "execution_count": 1,
                           "outputs": [{"output_type": "stream", "name": "stdout", "text": "42"}]}]
            }))
            rows = []
            for rev in [1, 2, 3]:
                name = f"source-{rev}.tar.gz"
                text = r"\documentclass{article}\begin{document}" + f"Revision {rev}\n\n"
                text += ("A repeated paragraph.\n\n" * 120 if rev < 3 else "New text.")
                data = (text + r"\end{document}").encode()
                with tarfile.open(root / name, "w:gz") as tar:
                    entry = tarfile.TarInfo("main.tex")
                    entry.size = len(data)
                    tar.addfile(entry, io.BytesIO(data))
                rows.append(dict(arxiv_id=f"2601.00001v{rev}", title="Sample", authors=["Example"],
                                 license=LICENSE, source=name, notebook="experiment.ipynb"))
            (root / "papers.json").write_text(json.dumps(rows))
            subprocess.run([sys.executable, str(HERE / "fetch_arxiv.py"), "--list", "papers.json",
                            "--out-dir", "converted", "--report", "report.json"], cwd=root, check=True)
            report = json.loads((root / "report.json").read_text())
            self.assertEqual([r["cell_count"] for r in report], [1, 1, 1])
            archive = root / "converted/2601.00001v1/2601.00001v1.mdz"
            with zipfile.ZipFile(archive) as zf:
                self.assertEqual(json.loads(zf.read("manifest.json"))["mdz_version"], "2.0.0")
                self.assertIn(b"Revision 1", zf.read("document.md"))
                self.assertIn(b"print(42)", zf.read("document.md"))
            subprocess.run(["bun", str(corpus.REPO_ROOT / "cli/src/index.ts"), "validate",
                            str(archive)], check=True)
            command = ["bun", str(HERE / "measure.ts"), "report.json", "converted"]
            result = json.loads(subprocess.check_output(command, cwd=root))
            self.assertEqual([row["strategy"] for row in result["pairs"]], ["delta", "full"])
            (root / "report.json").write_text(json.dumps(report[::2]))
            failed = subprocess.run(command, cwd=root, capture_output=True)
            self.assertNotEqual(failed.returncode, 0)
            self.assertIn(b"No consecutive", failed.stderr)


if __name__ == "__main__":
    unittest.main()
