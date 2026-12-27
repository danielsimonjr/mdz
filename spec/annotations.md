# Detached MDZ annotation signatures, version 1

This editor profile covers selection comments, replies and editorial decisions. It is separate from the archive
signatures in [MDZ §16](MDZ_FORMAT_SPECIFICATION_v2.0.md#162-securitysignatures).
A signature binds one annotation to the exact manifest and manuscript revision.
Asset bytes and other annotations are outside its scope.
It does not confer an editor role, authenticate a DID or endorse the archive.

## Storage and signing

An archive can contain a UTF-8 JSON object at `security/signatures.json`
with a `signatures` array. Append one object per signed annotation, preserving
other records. Each record has two string fields.

| Field | Meaning |
| --- | --- |
| `path` | ZIP path `annotations/<id>.json`, also the annotation's `id` |
| `jws` | Detached compact JWS per RFC 7515 Appendix F, using Ed25519 per RFC 8037 |

The annotation's `creator.id` is the RFC 9278 JWK thumbprint URI for the
signing public key. Append the unpadded base64url SHA-256 digest of the UTF-8
RFC 7638 canonical public JWK (`crv`, `kty`, `x` in that order) to
`urn:ietf:params:oauth:jwk-thumbprint:sha-256:`.

The protected header is UTF-8 JSON. Its `alg` is `EdDSA`, `typ` is
`mdz-annotation+jws`, `document` is the manifest's `document.id`, and
`path` is the exact ZIP path. The `jwk` is the public signing key with
`kty` equal to `OKP`, `crv` equal to `Ed25519` and `x` the unpadded
base64url encoding of the raw 32-byte public key. Private fields are forbidden.

The protected `revision` string consists of the lowercase hexadecimal
SHA-256 of the uncompressed `manifest.json` bytes, a literal period and
the lowercase hexadecimal SHA-256 of the uncompressed entry named by
`content.entry_point` (default `document.md`). Any byte change, including
whitespace, invalidates verification. The archive-relative annotation path
is signed. Moving the entire ZIP on disk has no effect.

Let H be the unpadded base64url encoding of the exact protected header bytes,
and P the same encoding of the **uncompressed annotation entry bytes**.
Sign the ASCII bytes of `H.P`. Write `H..S`, where S is the unpadded
base64url encoding of the 64-byte signature. No JSON reserialization or
newline conversion is permitted during verification.

## Verification and key handling

Recompute the protected revision and creator thumbprint. Require exact
matches for these fields, the protected path, annotation ID and document ID. Require the
algorithm, type and key parameters above. Reconstruct the JWS signing input
using the original H and the actual entry bytes. Verify the signature against
an independently trusted public key and require that key to match the JWK.
A self-contained key alone cannot establish signer identity. The sidebar
therefore continues to show unverified identities.

In editor mode, **Record decision** creates a signed `review-accept`,
`review-reject` or `review-request-changes` with role `editor` and
`target.source` set to the manuscript entry point. All three require a
key. Signing is optional for `replying` and `commenting`. A selection
comment targets the manuscript entry with a W3C `TextQuoteSelector`.
Its `exact` text and optional `prefix` and `suffix` must occur together
in the saved Markdown, with line endings normalized to LF for matching.
Signatures still cover the original bytes. Save edits before annotating.
Choose an existing unencrypted Ed25519 private PEM for each signature. The main process checks the new
signature before writing. Cancellation or invalid keys abort the write.
The editor does not persist private keys or send them to the renderer.
