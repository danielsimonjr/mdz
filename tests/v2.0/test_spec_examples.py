"""Validate normative manifest examples, archives and all published profiles."""
import json
import re
import unittest
from pathlib import Path
from zipfile import ZipFile

from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).resolve().parents[2]
SPEC = ROOT / "spec"


def validator(name):
    schema = json.loads((SPEC / name).read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema, format_checker=FormatChecker())


class SpecificationTests(unittest.TestCase):
    def test_manifest_examples(self):
        documents = list(SPEC.glob("MDZ_FORMAT_SPECIFICATION*.md"))
        self.assertEqual(len(documents), 3)
        for path in documents:
            schema = validator("manifest-v2.schema.json" if "v2.0" in path.name else "manifest.schema.json")
            blocks = re.findall(r"```json\n(.*?)\n```", path.read_text(encoding="utf-8"), re.S)
            manifests = [block for block in blocks if '"mdz_version"' in block]
            self.assertGreaterEqual(len(manifests), 3)
            for index, block in enumerate(manifests):
                with self.subTest(spec=path.name, example=index):
                    schema.validate(json.loads(block))

    def test_archives(self):
        schema = validator("manifest-v2.schema.json")
        paths = list((ROOT / "examples").rglob("*.mdz"))
        self.assertGreaterEqual(len(paths), 6)
        for path in paths:
            with self.subTest(archive=path.name), ZipFile(path) as archive:
                self.assertIsNone(archive.testzip())
                manifest = json.loads(archive.read("manifest.json"))
                schema.validate(manifest)
                self.assertIn(manifest["content"]["entry_point"], archive.namelist())
                if manifest["mdz_version"].startswith("2."):
                    self.assertEqual(archive.namelist()[0], "manifest.json")

    def test_profiles(self):
        schema = validator("profile.schema.json")
        profiles = list((SPEC / "profiles").glob("*.json"))
        self.assertGreaterEqual(len(profiles), 4)
        for path in profiles:
            with self.subTest(profile=path.name):
                profile = json.loads(path.read_text(encoding="utf-8"))
                self.assertEqual(profile["$schema"], schema.schema["$id"])
                schema.validate(profile)
                self.assertFalse(schema.is_valid({**profile, "version": "1"}))
                self.assertFalse(schema.is_valid({**profile, "required_extensions": "cell"}))


if __name__ == "__main__":
    unittest.main()
