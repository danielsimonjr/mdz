# MDZ 2.0.0 release candidate 1

Review snapshot dated 2026-12-27. The [specification](MDZ_FORMAT_SPECIFICATION_v2.0.md)
is awaiting approval. Use `mdz_version: "2.0.0"` in archives. The suffix
`-rc.1` identifies this review package only. The proposed media type is
`application/vnd.mdz-container+zip`.

## What changes for implementers

| Area | Release candidate behavior | Evidence |
| --- | --- | --- |
| Container and manifest, §§2–3, 10 | Require the primary file and declared alternatives. Apply one ordering rule to ZIP local headers. Dispatch earlier archives by version. | [Schema](manifest-v2.schema.json), [compatibility](compatibility.md), [archive cases](../tests/v2.0/validation.test.ts) |
| Markdown, §§4, 11–12 | A cell can be unexecuted. Render cached output safely. Resolve bounded local includes and fall back when external access is denied. | [ABNF](grammar/mdz-directives.abnf), [parser cases](../examples/v2/parser-fixtures/) |
| Annotations and history, §§5–6, 15 | Accept single and multiple parents. Require declared graphs to have unique nodes and acyclic edges. Keep detached annotation signatures separate. | [Annotation profile](annotations.md), [history cases](../tests/conformance/history/) |
| Integrity and signatures, §§7, 9, 16 | Hash the exact primary file bytes. Omit only the checksum member before JCS serialization. Link each signature entry to its predecessor. | [Known answers](integrity-vectors.json), [negative cases](../tests/conformance/integrity/) |
| Languages and variants, §§8, 17 | Resolve the locale first. Document variants apply to the default locale. | [Comprehensive archive](../examples/v2/comprehensive.mdz) |
| Profiles, §13 | Use one profile URI. Resolve the five bundled profiles locally. Identify the subset of rules checked. | [Profile schema](profile.schema.json), [profiles](profiles/) |
| Accessibility and conformance, §§14, 18–21 | Surface metadata and warnings, provide fallbacks, and distinguish author claims from verified results. | [Viewer tests](../tests/accessibility/README.md), [implementation coverage](../docs/SUPPORT_MATRIX.md) |

## Reviewing the package

Start with `spec/MDZ_FORMAT_SPECIFICATION_v2.0.md`. Verify the external
ZIP checksum before unpacking. From the unpacked directory run
`sha256sum -c SHA256SUMS`. No network access, viewer or kernel is needed
to inspect the sample files with a ZIP utility.

The comprehensive example contains illustrative signature bytes. Its
digests and chain links can be checked independently. The archive
signature metadata does not establish identity. The [paper template](../examples/scientific-paper/README.md)
is unsigned. The profile checker covers fields, extensions and required
file presence. The [MathTS workbook profile](profiles/mathts-workbook-v1.md)
adds strict manifest, member and size checks. Use MathTS to verify the
[workbook example](../examples/v2/mathts-workbook.mdz) against its
generated preview. Editorial rules, signer trust and full WCAG conformance
require separate review.

The specification is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
by the MDZ Format Authors. The repository software uses the [MIT license](../LICENSE).
Historical specifications and proposed extensions retain their own status.

## Reproducing the release checks

From a source checkout with Bun 1.4.2, Node.js 22 or later, Python 3.11+
and the `jsonschema[format]` and `lark` Python packages installed, run the following commands.

```sh
bun install --frozen-lockfile --ignore-scripts
bun run test
bun run typecheck
python tests/v2.0/test_spec_examples.py
python tests/conformance/run_conformance.py
node tests/conformance/integrity/run_integrity_conformance.js
bun tests/conformance/history/run_history_conformance.js
bun cli/src/index.ts validate examples/v2/comprehensive.mdz
python tools/build_spec_release.py --output dist/spec
```

The builder includes only explicitly selected files, fixes ZIP metadata,
and reads the result back to verify every byte. The standalone checksum
detects changes to the bundle. Distribute it through a trusted channel.

## Before final publication

- [ ] Complete review of [canonical names](../docs/rfcs/0001-mdz-canonical-names.md)
      and [candidate interoperability rules](../docs/rfcs/0000-v2-interoperability.md).
      Record the security review, two independent approvals and the
      seven-day final comment period under the [RFC process](../docs/governance/RFC_PROCESS.md).
- [ ] Record accepted RFC numbers and the effective date, resolve open
      [errata](errata.md) and update the version banner and release notes
      together. Keep the archive version at `2.0.0`.
- [ ] Run CI on the exact reviewed commit, compare two clean builds and
      verify archive and file checksums. Check the reader and authoring
      limits listed in the [support matrix](../docs/SUPPORT_MATRIX.md).
- [ ] With release authorization, tag `spec-v2.0.0`, publish the approved
      files, checksums and commit-pinned links, and update the version
      index. Track external publication, registration and adoption in
      [issue 45](https://github.com/danielsimonjr/mdz/issues/45).
      Package releases have independent version numbers.
