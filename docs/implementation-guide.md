# MDZ Implementation Guide

This guide walks you through building an MDZ reader/writer in any programming language.

## Prerequisites

You'll need:
- A ZIP library that supports DEFLATE compression
- A JSON parser
- A Markdown parser (for rendering; optional for extraction-only tools)

## Part 1: Reading MDZ Files

### Step 1: Open the Archive

MDZ files are standard ZIP archives. Open them with your language's ZIP library.

```python
# Python
import zipfile
with zipfile.ZipFile('document.mdz', 'r') as mdz:
    names = mdz.namelist()
```

```typescript
// TypeScript (JSZip)
import JSZip from 'jszip';
const zip = await JSZip.loadAsync(arrayBuffer);
```

```go
// Go
import "archive/zip"
reader, err := zip.OpenReader("document.mdz")
```

### Step 2: Read the Manifest

The manifest is always at the archive root as `manifest.json`.

```python
manifest_data = mdz.read('manifest.json')
manifest = json.loads(manifest_data)
```

**Required manifest fields:**
```json
{
  "mdz_version": "2.0.0",
  "document": {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "title": "Document Title",
    "created": "2026-01-10T12:00:00Z",
    "modified": "2026-01-10T12:00:00Z"
  },
  "content": {
    "entry_point": "document.md"
  }
}
```

**Validation rules:**
- `mdz_version` MUST be present and identify a supported edition (e.g. "2.0.0")
- `document.id` MUST be a valid UUID (RFC 4122)
- `document.title` MUST be a non-empty string
- Timestamps MUST be RFC 3339 date-times with a time zone
- `content.entry_point` MUST name a file in the archive

### Step 3: Read the Content

```python
entry_point = manifest['content']['entry_point']
content = mdz.read(entry_point).decode('utf-8')
```

### Step 4: Resolve Asset References

Markdown content references assets with relative paths:

```markdown
![Diagram](assets/images/diagram.png)
```

Your reader should:
1. Parse the Markdown for asset references
2. Extract referenced assets from the ZIP
3. Either serve them (web) or write them to disk (CLI)

**Asset path patterns to handle:**
- `![alt](assets/images/file.png)` - Standard images
- `::video[title]{src="assets/video/file.mp4"}` - Extended directives
- `[link](assets/documents/file.pdf)` - Document links

### Step 5: Handle Extended Directives (Optional)

MDZ extends CommonMark with custom directives:

| Directive | Purpose | Example |
|-----------|---------|---------|
| `::video` | Embedded video | `::video[Demo]{src="assets/video/demo.mp4"}` |
| `::audio` | Embedded audio | `::audio[Narration]{src="assets/audio/voice.mp3"}` |
| `::model` | 3D models | `::model[Part]{src="assets/models/part.gltf"}` |
| `::data` | Data visualization | `::data[Chart]{src="assets/data/stats.csv"}` |
| `::embed` | Embedded documents | `::embed[PDF]{src="assets/documents/file.pdf"}` |

Basic viewers can ignore these and show the bracketed text as a placeholder.

---

## Part 2: Writing MDZ Files

### Step 1: Generate Document Metadata

```python
import uuid
from datetime import datetime, timezone

doc_id = str(uuid.uuid4())
timestamp = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
```

### Step 2: Build the Manifest

```python
manifest = {
    "mdz_version": "2.0.0",
    "document": {
        "id": doc_id,
        "title": "My Document",
        "created": timestamp,
        "modified": timestamp,
        "version": "1.0.0",
        "language": "en"
    },
    "content": {
        "entry_point": "document.md",
        "encoding": "UTF-8",
        "markdown_variant": "CommonMark"
    },
    "assets": {
        "images": [],
        "video": [],
        "audio": [],
        "models": [],
        "documents": [],
        "data": [],
        "fonts": [],
        "other": []
    }
}
```

### Step 3: Register Assets

Assets are organized by category. Add entries to the appropriate category array:

```python
import hashlib
from pathlib import Path

image_bytes = Path("figure.png").read_bytes()
image_asset = {
    "path": "assets/images/figure.png",
    "mime_type": "image/png",
    "size_bytes": len(image_bytes),
    "content_hash": "sha256:" + hashlib.sha256(image_bytes).hexdigest(),
    "alt_text": "A diagram showing the architecture",
    "width": 800,
    "height": 600
}
manifest["assets"]["images"].append(image_asset)
```

**Asset categories and their directories:**

| Category | Directory | Common MIME types |
|----------|-----------|-------------------|
| Images | `assets/images/` | image/png, image/jpeg, image/svg+xml, image/webp |
| Video | `assets/video/` | video/mp4, video/webm |
| Audio | `assets/audio/` | audio/mpeg, audio/ogg, audio/wav |
| 3D Models | `assets/models/` | model/gltf+json, model/gltf-binary |
| Documents | `assets/documents/` | application/pdf |
| Data | `assets/data/` | text/csv, application/json |
| Fonts | `assets/fonts/` | font/woff2, font/ttf |

### Step 4: Create the Archive

```python
import zipfile

with zipfile.ZipFile('output.mdz', 'w', zipfile.ZIP_DEFLATED) as mdz:
    # Add manifest
    mdz.writestr('manifest.json', json.dumps(manifest, indent=2))

    # Add content
    mdz.writestr('document.md', markdown_content)

    mdz.writestr(image_asset["path"], image_bytes)
```

Use STORE or DEFLATE and relative paths with forward slashes.
Write `manifest.json` first. Follow [§10.2](../spec/MDZ_FORMAT_SPECIFICATION_v2.0.md#102-normative-ordering)
for the remaining local file headers.

---

## Part 3: Validation

### Required validation checks

Use the [compatibility rules](../spec/compatibility.md) before dispatch.
Validate the schema, paths, local member order and references independently.
For example, for canonical v2.0 input in the workspace, supply the local
ZIP members in physical order with uncompressed sizes as `{ name, size }`.

```javascript
import { manifestErrors } from "@mdz-format/validation";
import { parseManifest, archiveErrors } from "@mdz-format/validation/archive";

function checkArchive(manifestBytes, members) {
  const manifest = parseManifest(manifestBytes);
  const errors = manifestErrors(manifest);
  return errors.length ? errors : archiveErrors(manifest, members);
}
```

Check the actual bytes with `mdz verify` and review §16 for the limits
of structural verification. See the [integrity vector](../spec/integrity-vectors.json).

---

## Part 4: Error Handling

### Graceful Degradation

Good MDZ readers handle missing or malformed content gracefully:

| Situation | Recommended Behavior |
|-----------|---------------------|
| Missing optional manifest fields | Use sensible defaults |
| Unknown `mdz_version` | Report the unsupported edition |
| Unrecognized directive | Show directive text as placeholder |
| Missing asset file | Show placeholder, log warning |
| Corrupted asset | Skip asset, continue rendering |
| Invalid JSON in manifest | Fail with clear error message |

### Common Error Messages

```
MDZ Error: Missing required file 'manifest.json'
MDZ Error: Invalid manifest - missing 'document.title'
MDZ Error: Entry point 'document.md' not found in archive
MDZ Warning: Asset 'assets/images/fig1.png' referenced but not found
MDZ Error: Unsupported mdz_version '3.0.0'
```

---

## Part 5: Advanced Features

### Annotations (Optional)

Annotations follow the W3C Web Annotation Data Model:

```json
{
  "annotations": [
    {
      "id": "anno-001",
      "type": "Annotation",
      "motivation": "commenting",
      "created": "2026-01-10T12:00:00Z",
      "creator": { "name": "Reviewer" },
      "target": {
        "selector": {
          "type": "TextQuoteSelector",
          "exact": "specific text to annotate"
        }
      },
      "body": {
        "type": "TextualBody",
        "value": "This needs clarification."
      }
    }
  ]
}
```

Store in `annotations/annotations.json`.

### Version History (Optional)

```json
{
  "versions": [
    {
      "version": "1.0.0",
      "timestamp": "2026-01-01T00:00:00Z",
      "author": "Author Name",
      "message": "Initial version",
      "snapshot": "history/snapshots/v1.0.0.md",
      "type": "full"
    }
  ]
}
```

Store metadata in `history/versions.json`, snapshots in `history/snapshots/`.

### Extensions (Optional)

Third-party data goes under `extensions/{extension-id}/`:

```
extensions/
└── my-extension/
    ├── extension.json    # Extension metadata
    └── data.json         # Extension-specific data
```

---

## Complete Minimal Example

### Python Reader

```python
import zipfile
import json

def read_mdz(path):
    """Read an MDZ file and return its contents."""
    with zipfile.ZipFile(path, 'r') as mdz:
        # Read manifest
        manifest = json.loads(mdz.read('manifest.json'))

        # Read content
        entry = manifest['content']['entry_point']
        content = mdz.read(entry).decode('utf-8')

        # Read assets from all categories
        assets = {}
        asset_inventory = manifest.get('assets', {})
        for category, asset_list in asset_inventory.items():
            if isinstance(asset_list, list):
                for asset in asset_list:
                    asset_path = asset.get('path')
                    if asset_path and asset_path in mdz.namelist():
                        assets[asset_path] = mdz.read(asset_path)

        return {
            'manifest': manifest,
            'content': content,
            'assets': assets
        }
```

### Python Writer

```python
import zipfile
import json
import uuid
from datetime import datetime, timezone

def write_mdz(path, title, content, assets=None):
    """Create a new MDZ file."""
    assets = assets or []
    timestamp = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')

    manifest = {
        "mdz_version": "2.0.0",
        "document": {
            "id": str(uuid.uuid4()),
            "title": title,
            "created": timestamp,
            "modified": timestamp
        },
        "content": {
            "entry_point": "document.md"
        },
        "assets": {
            "images": [],
            "video": [],
            "audio": [],
            "models": [],
            "documents": [],
            "data": [],
            "fonts": [],
            "other": []
        }
    }

    # Map extensions to categories
    ext_to_category = {
        '.png': 'images', '.jpg': 'images', '.jpeg': 'images',
        '.gif': 'images', '.svg': 'images', '.webp': 'images',
        '.mp4': 'video', '.webm': 'video',
        '.mp3': 'audio', '.wav': 'audio', '.ogg': 'audio',
        '.gltf': 'models', '.glb': 'models',
        '.pdf': 'documents',
        '.csv': 'data', '.json': 'data'
    }

    import hashlib
    from pathlib import Path

    files = {}
    for local_path, archive_path, mime_type in assets:
        # Use trusted, distinct archive-relative names in this minimal writer.
        data = Path(local_path).read_bytes()
        files[archive_path] = data
        category = ext_to_category.get(Path(archive_path).suffix.lower(), 'other')
        manifest["assets"][category].append({
            "path": archive_path,
            "mime_type": mime_type,
            "size_bytes": len(data),
            "content_hash": "sha256:" + hashlib.sha256(data).hexdigest()
        })

    def order(name):
        return (not name.startswith(('assets/data/', 'assets/fonts/')), len(files[name]), name)

    with zipfile.ZipFile(path, 'x', zipfile.ZIP_DEFLATED) as mdz:
        mdz.writestr('manifest.json', json.dumps(manifest, indent=2))
        mdz.writestr('document.md', content)
        for name in sorted(files, key=order):
            mdz.writestr(name, files[name])

# Usage
write_mdz(
    'output.mdz',
    'My Document',
    '# Hello\n\nThis is my document.\n\n![Figure](assets/images/fig.png)',
    [('local/fig.png', 'assets/images/fig.png', 'image/png')]
)
```

---

## Testing Checklist

Before releasing your implementation:

- [ ] Can read the example document in `examples/`
- [ ] Can create a document that the web editor opens correctly
- [ ] Handles missing optional fields without crashing
- [ ] Produces valid ZIP files (test with standard tools)
- [ ] Uses forward slashes in all paths
- [ ] Generates valid UUIDs and timestamps
- [ ] Calculates correct file sizes for assets
- [ ] Preserves binary asset data without corruption

## Reference

- [Full Specification](../spec/MDZ_FORMAT_SPECIFICATION_v2.0.md)
- [TypeScript Implementation](../implementations/typescript/mdz_format.ts)
- [Python Implementation](../implementations/python/mdz_format.py)
