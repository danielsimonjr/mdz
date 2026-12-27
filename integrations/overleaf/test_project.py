import base64
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk"
                       "+A8AAQUBAScY42YAAAAASUVORK5CYII=")
MODULE = [sys.executable, "-m", "integrations.overleaf.project"]


def make_document(path, figure="figures/chart.png"):
    manifest = {"mdz_version": "2.0.0", "document": {"title": "Trial & Results",
                "authors": [{"name": "A. Example", "email": "private@example.org"}]},
                "content": {"entry_point": "paper.md"}}
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("manifest.json", json.dumps(manifest))
        archive.writestr("paper.md", f"# Findings\n\nMeasured $x^2$.\n\n![Chart]({figure})\n")
        archive.writestr(figure, PNG)
        archive.writestr("history/private.txt", "private")


class ProjectTest(unittest.TestCase):
    def test_transfer(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src, project, imported = root / "source.mdz", root / "project.zip", root / "new.mdz"
            make_document(src)
            subprocess.run([*MODULE, "export", src, project], check=True)
            with zipfile.ZipFile(project) as archive:
                self.assertEqual(set(archive.namelist()), {"main.tex", "figures/chart.png"})
                tex = archive.read("main.tex")
                self.assertIn(b"Findings", tex)
                self.assertIn(b"A. Example", tex)
                self.assertNotIn(b"private", tex)
                if shutil.which("pdflatex"):
                    archive.extractall(root)
                    subprocess.run(["pdflatex", "-no-shell-escape", "-halt-on-error",
                                    "-interaction=batchmode", "main.tex"], cwd=root, check=True)
                    self.assertTrue((root / "main.pdf").is_file())
            subprocess.run([*MODULE, "import", project, imported], check=True)
            with zipfile.ZipFile(imported) as archive:
                self.assertEqual(archive.read("figures/chart.png"), PNG)
                self.assertIn(b"Findings", archive.read("document.md"))
                manifest = json.loads(archive.read("manifest.json"))
                self.assertEqual(manifest["mdz_version"], "2.0.0")
                self.assertEqual(archive.namelist()[:2], ["manifest.json", "document.md"])
                self.assertEqual(manifest["document"]["content_id"],
                                 "sha256:" + hashlib.sha256(archive.read("document.md")).hexdigest())
                self.assertEqual(manifest["assets"]["images"][0]["content_hash"],
                                 "sha256:" + hashlib.sha256(PNG).hexdigest())
                self.assertEqual(manifest["document"]["title"], "Trial & Results")
                self.assertEqual(manifest["document"]["authors"], [{"name": "A. Example"}])

    def test_rejects_duplicate_versions(self):
        with tempfile.TemporaryDirectory() as tmp:
            src, out = Path(tmp) / "test.mdz", Path(tmp) / "project.zip"
            with zipfile.ZipFile(src, "w") as archive:
                archive.writestr("manifest.json", json.dumps({
                    "mdz_version": "2.0.0", "mdx_version": "2.0.0"
                }))
            proc = subprocess.run([*MODULE, "export", src, out], capture_output=True)
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn(b"Duplicate version fields", proc.stderr)
            self.assertFalse(out.exists())

    def test_rejects_unsafe_figures(self):
        with tempfile.TemporaryDirectory() as tmp:
            src, out = Path(tmp) / "test.mdz", Path(tmp) / "project.zip"
            make_document(src, "../chart.png")
            proc = subprocess.run([*MODULE, "export", src, out], capture_output=True)
            self.assertNotEqual(proc.returncode, 0)
            self.assertFalse(out.exists())
