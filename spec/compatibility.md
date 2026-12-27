# MDZ archive compatibility

New documents use the extension `.mdz`, the proposed media type
`application/vnd.mdz-container+zip` and a top-level `mdz_version` string.
The format version identifies the schema. It is independent of
`document.version`, which identifies a revision of the manuscript.

## Reading earlier archives

Readers MUST also recognize the earlier `.mdx` suffix, media type
`application/vnd.mdx-container+zip` and manifest field `mdx_version`.
Check the ZIP and its manifest before treating an input as an archive.
A suffix alone does not establish the content type.

1. Preserve original bytes for integrity and signature verification.
2. Require exactly one version field. Reject ambiguous inputs containing
   both spellings, even if their values agree.
3. Map the earlier field to `mdz_version` in the in-memory model before
   schema and profile validation. The schemas describe the canonical form.
4. For earlier annotations, read `mdx:status` and `mdx:replies` as
   `mdz:status` and `mdz:replies`. Reject an annotation that includes both
   spellings of the same property. Preserve existing IDs, references and
   author text. Never run a textual substitution on a user's document.
5. New exports MUST use the canonical spellings. If covered bytes change,
   regenerate their integrity metadata and obtain new signatures before
   claiming the result is signed. Keep the original archive available.

## Converting an unsigned archive

Run `mdz convert old.mdx -o paper.mdz` to make a separate copy. The CLI
refuses to overwrite the destination. Conversion preserves document text
and IDs. When changing a protected manifest, reissue it from the original
authoring tool and sign the new revision. The desktop editor prompts for a
new path for unsigned legacy archives. Use the CLI to convert older
annotation fields before editing.

## Updating applications

Import `MDZDocument` and `MDZManifest` from
`implementations/typescript/mdz_format.ts`. The Python example generator is
`implementations/python/mdz_format.py`. The CLI executable is `mdz`.
Applications that used earlier module paths, binary names, or type aliases
need updated imports and commands. Older readers that require the former
field must be upgraded before they can read new exports.
