import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest

from integrations.overleaf.test_project import make_document


class SubmissionTest(unittest.TestCase):
    def test_source_only_archive(self):
        with tempfile.TemporaryDirectory() as tmp:
            src, out = Path(tmp) / "paper.mdz", Path(tmp) / "source.tar.gz"
            make_document(src)
            command = [sys.executable, "-m", "integrations.arxiv.submission", src, out]
            metadata = json.loads(subprocess.check_output(command))
            self.assertEqual(metadata["authors"], ["A. Example"])
            self.assertEqual(metadata["title"], "Trial & Results")
            with tarfile.open(out, "r:gz") as archive:
                self.assertEqual(set(archive.getnames()), {"main.tex", "figures/chart.png"})
                self.assertIn(b"Findings", archive.extractfile("main.tex").read())
            self.assertNotEqual(subprocess.run(command, capture_output=True).returncode, 0)
