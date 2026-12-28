"""Validate normative manifest examples, archives and all published profiles."""
import hashlib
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
        v2 = validator("manifest-v2.schema.json")
        v1 = validator("manifest.schema.json")
        paths = list((ROOT / "examples").rglob("*.mdz"))
        self.assertGreaterEqual(len(paths), 6)
        for path in paths:
            with self.subTest(archive=path.name), ZipFile(path) as archive:
                self.assertIsNone(archive.testzip())
                manifest = json.loads(archive.read("manifest.json"))
                schema = v2 if manifest["mdz_version"].startswith("2.") else v1
                schema.validate(manifest)
                self.assertIn(manifest["content"]["entry_point"], archive.namelist())
                if manifest["mdz_version"].startswith("2."):
                    entries = sorted(archive.infolist(), key=lambda member: member.header_offset)
                    self.assertEqual(entries[0].filename, "manifest.json")
                    self.assertEqual(entries[0].header_offset, 0)
                    self.assertEqual(entries[1].filename, manifest["content"]["entry_point"])
                    self.assertEqual(len(entries), len(set(archive.namelist())))
                    self.check_digests(manifest, archive.read)

    def check_digests(self, manifest, read):
        def check(path, digest):
            algorithm, expected = digest.split(":")
            self.assertEqual(hashlib.new(algorithm, read(path)).hexdigest(), expected, path)

        if "content_id" in manifest["document"]:
            check(manifest["content"]["entry_point"], manifest["document"]["content_id"])
        for assets in manifest.get("assets", {}).values():
            for asset in assets:
                for file in [asset, *asset.get("variants", [])]:
                    data = read(file["path"])
                    self.assertEqual(file.get("size_bytes", len(data)), len(data))
                    if "content_hash" in file:
                        check(file["path"], file["content_hash"])

    def test_release_examples(self):
        schema = validator("manifest-v2.schema.json")
        profile = validator("profile.schema.json")
        text = (SPEC / "MDZ_FORMAT_SPECIFICATION_v2.0.md").read_text(encoding="utf-8")
        for block in re.findall(r"```json\n(.*?)\n```", text, re.S):
            obj = json.loads(block)
            if "required_manifest_fields" in obj:
                profile.validate(obj)
            if "nodes" in obj:
                nodes = {node["id"] for node in obj["nodes"]}
                self.assertEqual(len(nodes), len(obj["nodes"]))
                for edge in obj["edges"]:
                    self.assertTrue({edge["from"], edge["to"]} <= nodes)
        source = ROOT / "examples/scientific-paper/source"
        manifest = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
        schema.validate(manifest)
        self.check_digests(manifest, lambda name: (source / name).read_bytes())
        paper = json.loads((SPEC / "profiles/scientific-paper-v1.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["document"]["profile"], paper["id"])
        headings = (source / "document.md").read_text(encoding="utf-8").splitlines()
        for requirement in paper["required_sections"]:
            marker = "#" * requirement["level"] + " "
            self.assertTrue(any(re.search(requirement["heading_pattern"], line[len(marker):])
                                for line in headings if line.startswith(marker)), requirement)
        vector = json.loads((SPEC / "integrity-vectors.json").read_text(encoding="utf-8"))
        manifest = vector["manifest"]
        schema.validate(manifest)
        self.check_digests(manifest, lambda name: vector["files"][name].encode())
        checksum = manifest["security"]["integrity"].pop("manifest_checksum")
        self.assertEqual(manifest, json.loads(vector["canonical_manifest"]))
        self.assertEqual(checksum, "sha256:" + hashlib.sha256(vector["canonical_manifest"].encode()).hexdigest())

    def test_invalid_v2_values(self):
        schema = validator("manifest-v2.schema.json")
        manifest = json.loads((SPEC / "integrity-vectors.json").read_text(encoding="utf-8"))["manifest"]
        for version in ["3.0.0", "1.1.0", "2.1.0", "2.0.0-rc.1", "2.0.0\n", "2.0.00"]:
            self.assertFalse(schema.is_valid({**manifest, "mdz_version": version}), version)
        for digest in ["sha256:a", "sha256:" + "a"*64 + "\n", "sha512:" + "a"*64, "blake3:" + "0"*63]:
            invalid = {**manifest, "document": {**manifest["document"], "content_id": digest}}
            self.assertFalse(schema.is_valid(invalid), digest)
        for path in ["/abs", "../escape", "x//y", "x./z", "x /y", "a\\b", "folder/", "a"*256]:
            self.assertFalse(schema.is_valid({**manifest, "content": {"entry_point": path}}), path)

    def test_mathts_workbook_profile(self):
        schema = validator("mathts-workbook-v1.schema.json")
        profile = json.loads((SPEC / "profiles/mathts-workbook-v1.json").read_text(encoding="utf-8"))
        rules = {rule["rule"]: rule["value"] for rule in profile["validation_rules"]}
        self.assertEqual(rules["manifest_schema"], schema.schema["$id"])
        with ZipFile(ROOT / "examples/v2/mathts-workbook.mdz") as archive:
            manifest = json.loads(archive.read("manifest.json"))
            schema.validate(manifest)
            self.assertEqual(manifest["document"]["profile"], profile["id"])
            members = sorted(archive.infolist(), key=lambda entry: entry.header_offset)
            self.assertEqual([m.filename for m in members], rules["zip_members_in_order"])
            for member in members:
                self.assertLessEqual(member.file_size, rules["maximum_member_bytes"][member.filename])
                archive.read(member).decode("utf-8")
            manifest["security"]["permissions"]["allow_external_includes"] = True
            self.assertFalse(schema.is_valid(manifest))

    def test_profiles(self):
        schema = validator("profile.schema.json")
        profiles = list((SPEC / "profiles").glob("*.json"))
        self.assertGreaterEqual(len(profiles), 5)
        for path in profiles:
            with self.subTest(profile=path.name):
                profile = json.loads(path.read_text(encoding="utf-8"))
                self.assertEqual(profile["$schema"], schema.schema["$id"])
                schema.validate(profile)
                self.assertFalse(schema.is_valid({**profile, "version": "1"}))
                self.assertFalse(schema.is_valid({**profile, "required_extensions": "cell"}))


if __name__ == "__main__":
    unittest.main()
