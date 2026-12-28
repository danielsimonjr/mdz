# MathTS Workbook v1

- **Profile identifier** `https://mdz-format.org/profiles/mathts-workbook/v1`
- **Profile version** `1.0.0`
- **Wire versions** MDZ `2.0.0` and MathTS workbook `1.0`

This [MDZ §13 profile](../MDZ_FORMAT_SPECIFICATION_v2.0.md#13-document-profiles)
defines a self-contained distribution of one editable MathTS YAML workbook
and a static preview. The original workbook is authoritative. A reader
without MathTS can show the preview as ordinary Markdown. A MathTS reader
can recover the original bytes without reconstructing any cell from its
display text.

The [machine-readable profile](mathts-workbook-v1.json) and
[closed manifest schema](../mathts-workbook-v1.schema.json) are local
resources. The identifiers are stable names. Readers MUST NOT fetch a
profile, schema, kernel, image or other resource to process this archive.
The terms MUST, MUST NOT, SHOULD and MAY follow the MDZ specification.

For examples and documentation, visit the
[MDZ Format workbook page](https://danielsimonjr.com/mdz-format/#mathts).
The public website may move without changing the profile identifier.

## Archive

The file extension is `.mdz`. Use the MDZ media type
`application/vnd.mdz-container+zip`. A reader MUST check the root manifest,
version and exact profile URI before treating an MDZ document as a workbook.
An ordinary MDZ document may contain a YAML attachment for other reasons.

A conforming ZIP MUST contain exactly the following regular files in local
header order. Each file MUST be nonempty. Limits are inclusive.

| Order | Path | Uncompressed byte limit | Purpose |
|---:|---|---:|---|
| 1 | `manifest.json` | 65,536 | UTF-8 JSON manifest |
| 2 | `document.md` | 16,777,216 | UTF-8 preview |
| 3 | `assets/data/workbook.mtsw` | 8,388,608 | Original UTF-8 source |

The entire archive MUST fit within 33,554,432 bytes. Use a single disk,
ZIP version needed at most 2.0 and STORE (0) or DEFLATE (8). The only
permitted general-purpose bits are bit 11 (UTF-8) and, for DEFLATE, bits
1 and 2 (compression level). Filenames MUST match the ASCII paths above.
Records MUST be contiguous from byte zero through the end record. ZIP64,
encryption, data descriptors, extra fields, comments, directory entries,
links, non-regular files and padding are forbidden.

Central-directory order MAY differ. Each central record MUST refer to
exactly one corresponding local header. The names and common header
fields MUST agree, including method, flags, sizes and CRC-32. A reader
MUST check the directory, local bounds and declared limits before
inflating any member. It MUST bound expansion, consume the complete
compressed stream and check actual sizes and CRC-32 before using the data.

## Manifest and binding

Apply both the [MDZ manifest schema](../manifest-v2.schema.json) and
the [profile schema for workbook manifests](../mathts-workbook-v1.schema.json).
JSON member names MUST be unique, including after escape decoding.
The profile schema is closed. There are no other manifest fields.

- Use a lowercase UUID, nonempty title and UTC timestamps with milliseconds
  (`YYYY-MM-DDTHH:mm:ss.sssZ`). Use the exact profile identifier above.
- Writers SHOULD set `document.language` to the primary language of the
  preview. Use the MDZ 2.0 manifest's BCP 47 subset. The MathTS writer
  uses `en` for the English headings and instructions in `source-v1`.
  Readers MUST accept earlier distributions that omit this field.
- Use `document.md` as the sole entry point. Set `content.encoding` to
  `UTF-8`, `content.markdown_variant` to `CommonMark` and
  `content.extensions` to `["cell"]`. This declaration applies even
  when the source has no cells.
- Declare exactly one `assets.data` item with path
  `assets/data/workbook.mtsw`, MIME type `application/yaml`, encoding
  `utf-8`, original `size_bytes` and `content_hash`. Other standard
  asset categories MAY be present only as empty arrays.
- Set `document.content_id` to the digest of the preview and the asset
  `content_hash` to the digest of the original workbook. Each digest is
  `sha256:` followed by 64 lowercase hexadecimal characters. Check both
  hashes over the exact uncompressed bytes before use, including any
  original BOM, comments, line endings or trailing whitespace.
- Use the following root extension object. It identifies the source,
  source version and deterministic preview algorithm.

```json
{
  "extensions": {
    "mathts": {
      "version": "1.0.0",
      "config": {
        "source": "assets/data/workbook.mtsw",
        "source_version": "1.0",
        "preview": "source-v1"
      }
    }
  }
}
```

The manifest MUST declare `security.permissions` with all five flags
`allow_scripts`, `allow_kernels`, `allow_external_links`,
`allow_external_images` and `allow_external_includes` set to `false`.
This profile is unsigned. Checksums detect disagreement with the stored
values. They do not establish the identity of the author.

## Workbook source

Writers MUST embed the original bytes. Parsing and serializing the
workbook can change comments, scalar styles, unrecognized fields and
cached data. Readers MUST reject invalid UTF-8. Parse a separate text
view of the bytes with the MathTS v1 YAML rules. The root MUST be
a mapping with an explicit `cells` list, which MAY be empty. Accept an
omitted `version` as the v1 default or the exact string `"1.0"`. Reject
`mtsw_version`, numeric versions and any other version.

Parse exactly one YAML document using the core schema with merge keys
disabled. Mapping keys MUST be scalars and unique after conversion to
property names (null becomes the empty string, otherwise use ECMAScript
`String`). Reject aliases, parser warnings and errors, and the keys `__proto__`,
`prototype` and `constructor` at any depth. Apply the same checks to
embedded chart specifications. Each parsed YAML document MUST fit
within 200,000 visited syntax nodes and a visitor path of length 64,
counting mapping pairs, collections and scalars as in the MathTS v1
YAML visitor.

Apply MathTS parser and validation rules before packing or extracting.
Each cell MUST have a unique ID matching `[A-Za-z_][A-Za-z0-9_]*` and
exactly one supported type key. Supported types are `markdown`, `code`,
`data`, `equation`, `visualization` and `test`. The reserved `tensor`
and `export` types are outside v1. Each `depends_on` entry MUST be a
string cell ID. Every dependency MUST resolve and
the graph MUST be acyclic. A chart specification is a mapping. Its
optional `type` is `line`, `scatter` or `bar`. Both `x.data` and
`y.data` MUST be present. Check string data references against cell
IDs separately from dependency edges. These operations MUST NOT
evaluate expressions, run tests or treat cached values as trusted results.

## Deterministic preview (source-v1)

Regenerate `document.md` from the parsed MathTS v1 cells in document
order. Use the MathTS parser's cell content string. It preserves string
values, treats null as empty and serializes other values with the
MathTS YAML serializer before trimming. For non-string, non-null values
the v1 reference serialization is `stringify(value).trim()` from the
JavaScript `yaml` library (2.9.0 defaults). To avoid dependence on YAML
serialization style, authors SHOULD use string cell content, e.g. block
scalars for multiline text.

The following algorithm defines the exact bytes. It uses LF line
endings throughout. Start with three blocks separated by one blank line.

```markdown
# MathTS workbook

Static source preview. No cells were run to produce this document.

The original YAML is stored in `assets/data/workbook.mtsw`. Cached values are omitted from this preview.
```

Append blocks for each cell as follows.

1. Use a level-two heading beginning with two hash signs and a space.
   Append the one-based decimal index, a period, a space, the
   ID in single backticks, a space, U+00B7, a space and the lowercase
   type name.
2. For a nonempty dependency list, add a block starting with
   `Depends on ` followed by the dependency IDs in single backticks,
   separated by a comma and a space in declared order.
3. Normalize CRLF and bare CR in the parsed cell content to LF, then
   remove trailing whitespace as in ECMAScript `trimEnd()`. Preserve LF.
   Escape U+0000–U+0009, U+000B–U+001F, U+007F and any unpaired UTF-16
   surrogate as a literal backslash and lowercase `u` followed by four
   lowercase hex digits. This keeps all fenced lines within the
   [MDZ grammar](../grammar/mdz-directives.abnf). For example, the YAML
   scalar `"a\0b\tΔ"` produces the literal preview text `a\u0000b\u0009Δ`.
   Replace each backtick with the six literal characters `\u0060` and each
   non-overlapping `::` with the literal sequence `\u003a\u003a`.
   Escaping applies only to the preview. Empty content is allowed.
4. For nonempty `code` and `test` cells, use a frozen cell block like
   the example below. Prefix the ID with `cell-`. Use a triple-backtick
   opening fence immediately followed by `mathts`. For other cells,
   omit the directive and use the fence language `yaml` for `data` and
   `visualization`, or `text` otherwise. The directive, if present, ends
   with one LF immediately before the opening fence. The opening line,
   escaped content and bare closing triple-backtick fence are separated
   by single LFs, even for empty content.

````markdown
## 2. `double` · code

Depends on `n`

::cell{language="mathts" id="cell-double" frozen="true"}
```mathts
2 * n
```
````

Join all blocks with two LFs, append exactly one final LF and encode
as UTF-8 without a BOM. Do not add rendered outputs or errors. Readers
performing workbook extraction MUST compare generated bytes against
`document.md` and reject a mismatch even if both stored hashes verify.
The preview is a read-only projection. Changes to the workbook require
regenerating the distribution.

## Verification and use

The [interoperability example](../../examples/v2/mathts-workbook.mdz)
is an unsigned workbook. Use the following commands with the MDZ and
MathTS CLIs. Choose new destination files.

```sh
mtsw pack input.mtsw -o output.mdz
mdz validate output.mdz --profile mathts-workbook-v1
mtsw extract output.mdz -o recovered.mtsw
cmp input.mtsw recovered.mtsw
```

The MathTS command `mtsw export input.mtsw --format mdz -o output.mdz`
is another spelling of the same static pack operation. Never execute
code on pack, inspection, preview or extraction. Write only the verified
original bytes to the explicitly chosen target. Do not overwrite an
existing destination, interpret a member name as an output path or write
partial output on failure.

The MDZ CLI resolves `mathts-workbook`, `mathts-workbook-v1` and the
full URI offline. It checks the declared profile automatically and checks
for the exact binding when explicitly requested. These checks cover the
manifest, member names and local order, sizes, UTF-8 and digests.
**Partial validation** leaves raw ZIP envelope checks, YAML and graph
validation, chart references and preview regeneration to MathTS.
A generic MDZ viewer MAY display the preview but MUST treat its content
as untrusted and enforce normal MDZ sanitization and execution restrictions.

The embedded source can include private metadata, comments and previously
cached values even though the preview omits outputs. Review the original
workbook before distributing the archive.
