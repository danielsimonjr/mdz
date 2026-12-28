"""Regression tests for relative links in the offline specification kit."""
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))
import build_spec_release as release


PROFILE = "spec/profiles/mathts-workbook-v1.md"
FIXTURE = "examples/v2/mathts-workbook.mdz"
EXAMPLE = """````markdown
```mathts
2 * n
```
[Inside the example](missing.md)
````

[Interoperability example](../../examples/v2/mathts-workbook.mdz)

```sh
mtsw extract study.mdz -o copy.mtsw
```
"""


class ReleaseLinkTests(unittest.TestCase):
    def test_only_matching_fences_restore_prose(self):
        text = "  ~~~md\n```\n[example](ignored)\n~~~ trailing text\n  ~~~~ \t\n[actual](checked)"
        self.assertEqual(release.prose_for_links(text), "[actual](checked)")

    def test_nested_example_does_not_hide_the_next_link(self):
        with TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            (root / PROFILE).parent.mkdir(parents=True)
            for name in (release.SPEC, release.NOTES):
                (root / name).write_text("2.0.0 release candidate 1", encoding="utf-8")
            (root / PROFILE).write_text(EXAMPLE, encoding="utf-8")
            with patch.object(release, "ROOT", root), patch.object(release, "FILES", ("**/*.*",)):
                with self.assertRaises(ValueError) as error:
                    release.collect()
                self.assertEqual(str(error.exception), f"{PROFILE} links to missing release input {FIXTURE}")
                (root / FIXTURE).parent.mkdir(parents=True)
                (root / FIXTURE).write_bytes(b"example")
                # The fake link inside the longer fence must remain unchecked.
                self.assertIn(FIXTURE, release.collect())


if __name__ == "__main__":
    unittest.main()
