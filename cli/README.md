# MDZ CLI

Command-line tool for working with MDZ (Markdown Zipped Container) files.

## Installation

```bash
cd cli
bun install
```

## Save a legacy archive as MDZ

Legacy inputs are read-only. Create a new copy before editing or adding a
snapshot. The source stays unchanged. Choose a fresh filename for each
conversion, creation or import.

```bash
mdz convert old.mdx -o revised.mdz
mdz edit revised.mdz
```

Conversion changes the legacy manifest version key without upgrading the
declared format version. Older URI fields, resource identifiers and links
remain verbatim. Review them before distributing the copy. For archives
with embedded or detached signatures or a manifest checksum, reissue the
archive in its authoring tool instead of converting it.

## Usage

```bash
# Show help
bun src/index.ts --help

# Or if installed globally
mdz --help
```

## Commands

### View - Open in Browser
```bash
mdz view document.mdz
mdz v document.mdz -p 8080  # Custom port
```
Opens a script-free Markdown preview on the loopback interface. The viewer
uses the default locale, displays embedded images, and offers local assets
as downloads. It displays raw HTML as text and never loads remote images.
HTTP and HTTPS links require `security.permissions.allow_external_links` to
be true.

### Extract - Extract Contents
```bash
mdz extract document.mdz
mdz x document.mdz ./output -f  # Custom output, force overwrite
```
Extracts the MDZ archive contents to a folder for inspection.

### Info - Display Information
```bash
mdz info document.mdz
mdz i document.mdz -c  # Show content
mdz i document.mdz -m  # Show manifest
mdz i document.mdz -a  # Show asset details
```
Displays document metadata, authors, assets, and features in the terminal.

### Edit - Interactive Editor
```bash
mdz edit document.mdz
mdz e document.mdz
```
Opens an interactive editor to modify:
- Document metadata (title, description, version)
- Authors
- Content
- Assets
- Settings and extensions

### Create - New Document
```bash
mdz create
mdz c "My Document" -t article -o my-doc.mdz
```
Creates a new MDZ document with templates:
- `blank` - Empty document
- `article` - Blog post structure
- `report` - Business report
- `presentation` - Slide-style document

### Validate - Validate Structure
```bash
mdz validate document.mdz
mdz val document.mdz -v  # Verbose output
mdz validate workbook.mdz --profile mathts-workbook-v1
```
The validator applies the v2.0 schema and checks archive paths, ZIP streaming
order, UTF-8 entry points, locale and variant files, asset inventories and
declared digests. It reports unlisted assets and missing recommended fields
as warnings. Older archives use the v1 compatibility checks.

The CLI reads archives into memory. During profile discovery, `validate`
and `verify` accept regular files up to 512 MiB on disk and limit manifest
expansion to 8 MiB. Both enforce the tighter 32 MiB archive and 64 KiB
manifest limits once they identify a MathTS workbook. An explicit MathTS
profile applies those tighter limits before reading or inflating the file.

When a document declares the
[MathTS workbook profile](../spec/profiles/mathts-workbook-v1.md),
validation automatically checks its manifest, member names, order,
limits, UTF-8 and SHA-256 digests. Explicit `--profile` also requires
the profile URI to match. Use `mtsw extract workbook.mdz -o new.mtsw`
for the ZIP envelope, YAML and preview checks and lossless recovery.
The CLI refuses generic edits and new snapshots for this profile.
These workbooks are unsigned. Matching digests cannot establish the
author's identity. Use new output paths for workbook EPUB and JATS
exports, accessibility reports (`--a11y-report`) and snapshot exports.

Returns exit code 1 if validation fails (useful for CI/CD).

### Verify archive integrity

```bash
mdz verify document.mdz --allow-unverified-signatures
```

The CLI checks content digests, the canonical v2.0 manifest checksum and
signature-chain links. It cannot authenticate signature values or establish
a signer's identity. Signed archives fail verification. The flag permits
unsigned archives to succeed when the remaining checks pass.

## Building Executable

```bash
bun run build          # Windows x64
bun run build:all      # All platforms
```

Creates standalone executables in `dist/` folder.

## License

MIT
