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
Opens the MDZ document in a web browser with full rendering.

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
```
Validates the MDZ document structure and manifest, checking for:
- Required files (manifest.json, entry point)
- Manifest schema compliance
- Asset inventory correctness
- Checksum verification
- Common issues (backslashes, orphaned assets, etc.)

Returns exit code 1 if validation fails (useful for CI/CD).

## Building Executable

```bash
bun run build          # Windows x64
bun run build:all      # All platforms
```

Creates standalone executables in `dist/` folder.

## License

MIT
