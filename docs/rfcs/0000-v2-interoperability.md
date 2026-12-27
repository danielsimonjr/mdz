# Proposed MDZ v2.0 interoperability rules

| Field | Value |
| --- | --- |
| Status | Draft for review |
| Start date | 2026-12-27 |
| Target | MDZ 2.0.0 |
| Related proposal | [Canonical names](0001-mdz-canonical-names.md) |
| Review | Pending editor assignment and independent security review |

## Summary and motivation

Two readers could follow the draft and disagree about which bytes to
hash, which language to open, or whether a ZIP writer was conformant.
This proposal reconciles the implementations and defines a single set of
testable rules in the [candidate](../../spec/MDZ_FORMAT_SPECIFICATION_v2.0.md).

## Detailed design

- **§§2–3, 10.** Validate the original edition after normalizing legacy
  names in memory. Require safe, unique paths and a primary entry point
  in v2.0. Check local ZIP header order with §10.2 as the single authority.
- **§§8, 17.** Match locale tags without case sensitivity. Select a
  document variant only within the default locale. Require unique IDs.
- **§9.** Hash uncompressed primary entry bytes for `document.content_id`.
  Require complete, lowercase digests and equal aliases. For the manifest
  digest retain both parent objects and omit only the checksum member
  before RFC 8785 serialization.
- **§§11–13.** Permit unexecuted cells, bound include resolution, and
  require validators to disclose limited profile checks. The scientific
  profile uses the existing author URL field for an ORCID URI and a
  custom role URI for a corresponding author.
- **§§14–16.** Check declared accessibility resources and graph edges.
  Require exactly one root in a declared signature array and the existing
  domain-separated link for each subsequent entry. Chain validation
  cannot establish signer authenticity.

## Compatibility and migration

Retain the [earlier input contract](../../spec/compatibility.md) for at
least the project compatibility window. Earlier draft archives with
invalid paths, incomplete digests or stale links can fail strict validation.
Keep originals and apply §21 to create separate revised archives.
Do not relabel changed signed bytes as verified. The [known answers](../../spec/integrity-vectors.json)
and [conformance tests](../../tests/v2.0/validation.test.ts) cover the
proposed behavior.

## Security considerations

Follow the [threat model](../security/THREAT_MODEL.md). The checks must
precede extraction, include expansion or any trust decision. Never execute
an archive on open. Unsupported or unverified signatures must remain
untrusted. Archive-wide signature payloads require an independently
reviewed profile. Detached annotation signatures have their own scope.

## Alternatives and prior art

The draft's composite content ID changes when metadata or ZIP order
changes. The primary-file approach follows the [existing design](../decisions/content-addressing-evolution.md)
and leaves separate asset and manifest digests available. Hashing the
serialized manifest including its own checksum is self-referential.
[RFC 8785](https://www.rfc-editor.org/rfc/rfc8785) defines the canonical
encoding after removal of that field.

## Open review questions

Confirm migration impact for pre-release archives, agree on the security
review outcome and decide whether an archive signing profile should be
standardized separately. Record the review period and final decision
under the [RFC process](../governance/RFC_PROCESS.md).
