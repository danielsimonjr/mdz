# RFC-0001 Canonical MDZ names and portable readers

- Start date 2026-12-27
- Target MDZ 2.0 draft and the updated reference tools
- Status Draft
- Discussion [#43](https://github.com/danielsimonjr/mdz/issues/43)
- Implementation [#44](https://github.com/danielsimonjr/mdz/issues/44)

## Summary and motivation

Use the same format name for package metadata, type names, CLI output,
schema fields and examples. Older archives must remain accessible to
readers, including the new read-only Swift, Kotlin and Go libraries.

## Design and compatibility

[The migration contract](../../spec/compatibility.md) defines accepted
inputs, write behavior and collision handling. New archives require
`mdz_version`. Keeping two writable fields would permit conflicting
format declarations. Existing applications must update imports and
upgrade readers before accepting new archives. Continue supporting older
input for at least twelve months after acceptance.

The [reader packages](../../bindings/README.md) expose manifest metadata
and UTF-8 entry content without running executable cells. Repository
maintainers review shared fixtures and changes to these APIs. Native
application release commitments require separate maintainers.

## Verification and security

Check both version spellings and ambiguous input against the CLI,
reference implementations and shared archive fixtures. Validate example
manifests against the schemas. Readers must preserve signed byte sequences
and reject malformed or oversized entries. Signature verification and trust
decisions remain separate from document parsing.

## Open decisions

Maintainers must review versioning and release timing before tagging a
stable specification. Apply the [RFC process](../governance/RFC_PROCESS.md)
to record a decision and any subsequent errata.
