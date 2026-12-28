# MDZ specifications

| Version | Format | Manifest |
| --- | --- | --- |
| 2.0.0-rc.1 | [Executable documents](MDZ_FORMAT_SPECIFICATION_v2.0.md) | [JSON Schema](manifest-v2.schema.json) |
| 1.1 historical | [Alignment and attributes](MDZ_FORMAT_SPECIFICATION_v1.1.md) | [JSON Schema](manifest.schema.json) |
| 1.0 historical | [Original container](MDZ_FORMAT_SPECIFICATION.md) | [Compatible 1.x schema](manifest.schema.json) |

Read the [compatibility rules](compatibility.md) before opening an older
archive. See [grammar](grammar/README.md), [profiles](profiles/),
[profile schema](profile.schema.json), [annotation signatures](annotations.md)
and [extensions](extensions/) for implementation details. The
[MathTS workbook profile](profiles/mathts-workbook-v1.md) pairs an
unchanged YAML source with a static preview.

## Release candidate

Review the [release notes and checklist](RELEASE-v2.0.md) and
[known-answer integrity vector](integrity-vectors.json).
[`@mdz-format/validation`](package.json) provides the portable schema,
profile and archive checks used by repository tools.

## Change and release process

Propose changes in [RFCs](../docs/rfcs/) following the
[review process](../docs/governance/RFC_PROCESS.md). Track corrections in
the [errata register](errata.md). Before tagging an approved revision, run
`python tests/v2.0/test_spec_examples.py` with the Python `jsonschema`
package installed, check the parser conformance suites and follow the
[release checklist](../docs/governance/RELEASE_ENGINEERING.md).
Archive the versioned Markdown, schemas and examples together at the tag.
