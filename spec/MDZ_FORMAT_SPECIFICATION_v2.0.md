# MDZ Format Specification (Markdown Zipped Container)

## Version 2.0.0 — Release Candidate 1

| Property | Value |
| --- | --- |
| Review snapshot | 2026-12-27, pending final approval |
| Manifest version | `"2.0.0"` |
| Proposed media type | `application/vnd.mdz-container+zip` |
| Extension | `.mdz` |
| ZIP local header | `50 4b 03 04` |
| Previous edition | [v1.1.0](MDZ_FORMAT_SPECIFICATION_v1.1.md) |

See the [release notes](RELEASE-v2.0.md), [errata](errata.md) and
[reader compatibility rules](compatibility.md).

---

## 1. Overview

MDZ (Markdown Zipped Container) is an open document format that packages
Markdown content with embedded media assets into a single, portable, self-
contained archive. The format is designed to be universally readable,
gracefully degradable, streamable, and capable of rich interactivity when
processed by capable viewers.

### 1.1 What's New in v2.0

A v2.0 reader can open v1.1 documents using the earlier format rules.
The new features are optional. New v2.0 archives follow the ordering,
path and manifest requirements in §§2–3 and 10.

Ten capability additions, each specified in its own section:

1. **Internationalization** (§8) — multi-locale content bundling
2. **Content-addressed storage** (§9) — optional `assets/by-hash/` with dedup + verifiable immutability
3. **Streaming-friendly archive ordering** (§10) — normalized file order so viewers can read metadata and content before media
4. **Computational cells** (§11) — `::cell` directive with cached outputs + kernel specs
5. **Transclusion** (§12) — `::include` directive for cross-file and cross-document composition
6. **Document profiles** (§13) — typed documents with machine-checkable structural requirements
7. **Rich accessibility model** (§14) — long descriptions, audio-description tracks, sign-language tracks, MathML fallbacks, content warnings, reading level
8. **Provenance and fork graph** (§15) — multiple parent versions, derived-from chain, Git-like history DAG
9. **Multiple signatures + decentralized identity** (§16) — `signatures[]` with roles, DIDs, and signature chains
10. **Responsive asset variants + content negotiation** (§17) — per-asset `variants[]` and document-level `content.variants[]`

### 1.2 Design Goals (unchanged from v1.x)

1. **Universal Accessibility** — any ZIP utility can extract the contents; any text editor can read the Markdown.
2. **Graceful Degradation** — basic renderers show text and standard images; advanced viewers unlock full interactivity.
3. **Web Standards Alignment** — embedded media types correspond to standard MIME types renderable in web browsers.
4. **Version Control Friendly** — text-based manifest and Markdown content enable meaningful diffs.
5. **Extensibility** — plugin architecture allows custom renderers and content types without breaking compatibility.
6. **Collaboration Support** — built-in structures for annotations, comments, and version history.

### 1.3 New design goals added in v2.0

7. **International by default** — a single archive can carry content in multiple locales with fallback resolution.
8. **Streamable** — archive byte-order lets viewers render text before media arrives.
9. **Verifiable integrity** — check content digests and links between ordered signer declarations.
10. **Composable** — documents can transclude content from siblings or other documents.
11. **Accessible by default** — documents and assets carry accessibility metadata.

### 1.4 Terminology

The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT",
"SHOULD", "SHOULD NOT", "RECOMMENDED", "MAY", and "OPTIONAL" in this
document have the meanings specified in [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119)
and [RFC 8174](https://www.rfc-editor.org/rfc/rfc8174) when they appear
in uppercase. The [manifest schema](manifest-v2.schema.json) governs
JSON structure. This text governs relationships between fields, file
contents and processing. The v2.0 productions and constraints of the
[directive grammar](grammar/mdz-directives.abnf) govern directive syntax.
Productions marked v2.1, separate draft extensions, software behavior
and illustrative examples do not add requirements to this edition.

### 1.5 Relationship to Existing Formats

| Format         | Strengths                         | MDZ v2.0 Advantage                                             |
| -------------- | --------------------------------- | -------------------------------------------------------------- |
| DOCX           | Rich formatting, wide support     | Human-readable source, multi-locale, accessible by default     |
| PDF            | Print fidelity, universal viewing | Editable source, streamable, true interactivity, forkable      |
| 3D PDF         | Embedded 3D models                | Open format, modern 3D standards (glTF), no proprietary tools  |
| HTML           | Web-native, interactive           | Self-contained, offline-capable, version-controlled, signed    |
| EPUB           | E-book standard, i18n, a11y       | Simpler structure, computational cells, content-addressed      |
| Jupyter `.ipynb` | Computational notebooks         | Multi-asset container, collaboration, accessibility built-in   |
| Plain Markdown | Simple, readable                  | Bundled assets, rich metadata, collaboration, profiles         |

---

## 2. Archive Structure

An MDZ archive MUST use ZIP with unencrypted entries stored using
STORE (method 0) or DEFLATE (method 8). File names, the JSON manifest
and Markdown use UTF-8. If supplied, `content.encoding` MUST identify UTF-8. The following tree illustrates possible paths.
See §10.2 for the physical order of members.

```
document.mdz (ZIP container)
│
├── manifest.json              # REQUIRED: Document metadata and content inventory
├── document.md                # Primary Markdown at content.entry_point
│
├── locales/                   # OPTIONAL (§8): Localized entry points per BCP 47 tag
│   ├── es/
│   │   └── document.md
│   └── ja/
│       └── document.md
│
├── variants/                  # OPTIONAL (§17): Document-level variants (short/long, technical/layperson)
│   ├── short/
│   │   └── document.md
│   └── technical/
│       └── document.md
│
├── assets/                    # OPTIONAL (if assets exist): All embedded assets
│   ├── images/                # Raster and vector images
│   ├── video/                 # Video files and captions/descriptions
│   ├── audio/                 # Audio files and transcripts
│   ├── models/                # 3D model content
│   ├── documents/             # Embedded documents
│   ├── data/                  # Structured data files
│   ├── fonts/                 # Embedded fonts
│   ├── other/                 # Uncategorized assets
│   └── by-hash/               # OPTIONAL (§9): Content-addressed storage
│       └── sha256/
│           └── <digest>[.<ext>]
│
├── styles/                    # OPTIONAL: Presentation customization
│
├── scripts/                   # OPTIONAL: Interactive content (sandboxed)
│
├── kernels/                   # OPTIONAL (§11): Computational-cell kernel specs
│   └── <kernel-id>.json
│
├── history/                   # OPTIONAL: Version history (§15 extends v1.1 history)
│   ├── versions.json
│   ├── graph.json             # OPTIONAL (§15): Fork/merge DAG
│   └── snapshots/
│
├── annotations/               # OPTIONAL: Collaborative annotations
│
├── profiles/                  # OPTIONAL (§13): Local profile caches
│   └── <profile-id>.json
│
└── extensions/                # OPTIONAL: Plugin/extension data
```

### 2.1 Required Components

A v2.0 archive MUST contain one root `manifest.json` and the primary
Markdown file named by `content.entry_point`. The filename `document.md`
is conventional. Each additional locale or variant entry point MUST
also resolve to a file. Multiple declarations MAY reference one file.

### 2.2 Optional Components

Directories shown above are optional. Every declared local asset,
including each locale alternative and responsive variant, MUST resolve
inside the archive.

### 2.3 Path Conventions

- File paths MUST be relative to the archive root, case-sensitive and
  at most 255 Unicode scalar values long, including separators.
- Use `/` as the separator. Empty components, `.`, `..`, backslashes,
  C0 and C1 controls, DEL and the characters `< > : " | ? *` are forbidden.
  Components MUST NOT end with an ASCII space or a period.
- An explicit ZIP directory member has one trailing slash. A file path
  MUST NOT have one. Duplicate names and file/directory collisions are
  invalid. Readers MUST reject unsafe paths before extraction and MUST
  prevent writes through links or aliases outside the destination.
- Writers SHOULD use lowercase names with hyphens. Readers MUST preserve
  case and MUST NOT silently normalize different names to one file.

### 2.4 Archive Ordering

Section 10.2 defines the required order of ZIP local file headers.

---

## 3. Manifest Schema

Validate `manifest.json` as a JSON object against the [Draft 2020-12
schema](manifest-v2.schema.json), including format assertions. Writers
MUST emit unique member names in every object. Use RFC 3339 timestamps
with a time zone. The release candidate label belongs to this document.
The wire version remains `2.0.0`. Patch revisions use `2.0.N` with a
non-negative decimal integer and no leading zeroes.

### 3.1 Example v2.0 Manifest

Digest and signature values in this example illustrate the data types. They do not authenticate any document.

```json
{
  "$schema": "https://mdz-format.org/schemas/manifest-v2.schema.json",
  "mdz_version": "2.0.0",

  "document": {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "content_id": "blake3:1a2b3c0000000000000000000000000000000000000000000000000000000000",
    "title": "Document Title",
    "subtitle": "Optional Subtitle",
    "description": "Brief description of the document",
    "authors": [
      { "name": "Author Name", "email": "author@example.com", "did": "did:web:author.example.com" }
    ],
    "contributors": [],
    "created": "2026-04-24T12:00:00Z",
    "modified": "2026-04-24T14:30:00Z",
    "published": "2026-04-24T14:30:00Z",
    "version": "1.0.0",
    "language": "en-US",
    "license": { "type": "CC-BY-4.0", "url": "https://creativecommons.org/licenses/by/4.0/" },
    "copyright": "© 2026 Author Name",
    "keywords": ["documentation", "specification"],
    "category": "technical-documentation",
    "subject": "Software Specification",
    "cover_image": "assets/images/cover.png",

    "profile": "https://mdz-format.org/profiles/scientific-paper/v1",
    "derived_from": [
      { "id": "urn:mdz:doc:abc-123", "version": "2.1.0", "relation": "fork" }
    ],
    "accessibility": {
      "summary": "Text with captions and audio descriptions for all video.",
      "reading_level": "grade-11",
      "content_warnings": [],
      "features": ["captions", "audio-description", "long-description", "mathml"],
      "hazards": []
    }
  },

  "content": {
    "entry_point": "document.md",
    "encoding": "UTF-8",
    "markdown_variant": "CommonMark",
    "markdown_version": "0.31",
    "extensions": [
      "tables", "footnotes", "task-lists", "math", "strikethrough", "autolinks",
      "attributes", "alignment",
      "include", "cell", "locales", "variants"
    ],
    "additional_files": [
      { "path": "appendix.md", "title": "Appendix A" }
    ],
    "includes": [
      { "id": "boilerplate", "target": "mdz://urn:mdz:doc:shared-legal/document.md" }
    ],
    "locales": {
      "default": "en-US",
      "available": [
        { "tag": "en-US", "entry_point": "document.md", "title": "Document Title" },
        { "tag": "es-ES", "entry_point": "locales/es/document.md", "title": "Título del Documento" },
        { "tag": "ja-JP", "entry_point": "locales/ja/document.md", "title": "文書タイトル" }
      ],
      "fallback": ["en-US"]
    },
    "variants": [
      { "id": "short", "entry_point": "variants/short/document.md", "audience": "executive-summary" },
      { "id": "technical", "entry_point": "variants/technical/document.md", "audience": "specialist" }
    ]
  },

  "assets": {
    "images": [
      {
        "path": "assets/images/figure-01.png",
        "content_hash": "sha256:a3f2b8c900000000000000000000000000000000000000000000000000000000",
        "mime_type": "image/png",
        "size_bytes": 245760,
        "width": 1920,
        "height": 1080,
        "alt_text": "System architecture diagram",
        "accessibility": {
          "long_description": "A layered architecture diagram showing three tiers...",
          "long_description_path": "assets/images/figure-01.description.md"
        },
        "variants": [
          { "path": "assets/images/figure-01@2x.png", "width": 3840, "height": 2160, "density": "2x" },
          { "path": "assets/images/figure-01.avif", "mime_type": "image/avif", "formats": ["avif"] },
          { "path": "assets/images/figure-01.webp", "mime_type": "image/webp", "formats": ["webp"] }
        ]
      }
    ],
    "video": [
      {
        "path": "assets/video/demo.mp4",
        "content_hash": "sha256:b4e3c9d000000000000000000000000000000000000000000000000000000000",
        "mime_type": "video/mp4",
        "size_bytes": 15728640,
        "width": 1920,
        "height": 1080,
        "duration_seconds": 120.5,
        "captions": [
          { "path": "assets/video/demo.en.vtt", "language": "en", "label": "English", "kind": "subtitles", "default": true }
        ],
        "accessibility": {
          "audio_description_track": "assets/video/demo.en.ad.mp3",
          "sign_language_track": "assets/video/demo.en.asl.mp4",
          "extended_descriptions": "assets/video/demo.en.ext.vtt"
        }
      }
    ],
    "models": [],
    "documents": [],
    "data": [
      {
        "path": "assets/data/measurements.csv",
        "content_hash": "sha256:f8a9b0c100000000000000000000000000000000000000000000000000000000",
        "mime_type": "text/csv",
        "size_bytes": 2048,
        "rows": 1500,
        "columns": 8,
        "has_header": true,
        "schema_ref": "assets/data/measurements.schema.json"
      }
    ],
    "fonts": [],
    "other": []
  },

  "styles": { "theme": "styles/theme.css" },
  "rendering": {
    "math_renderer": "katex",
    "table_of_contents": { "enabled": true, "depth": 3 }
  },

  "interactivity": {
    "scripts": [],
    "kernels": [
      { "id": "python3", "spec_path": "kernels/python3.json", "language": "python", "version": "3.11" }
    ],
    "required_capabilities": ["video"],
    "optional_capabilities": ["webgpu", "kernel:python3"],
    "fallback_behavior": "show-cached-output"
  },

  "collaboration": {
    "allow_annotations": true,
    "annotation_types": ["comment", "highlight", "suggestion", "question", "bookmark"]
  },

  "history": {
    "enabled": true,
    "versions_file": "history/versions.json",
    "graph_file": "history/graph.json",
    "snapshots_directory": "history/snapshots",
    "retention_policy": "all",
    "diff_format": "unified"
  },

  "security": {
    "integrity": { "algorithm": "sha256", "manifest_checksum": "sha256:0000000000000000000000000000000000000000000000000000000000000000" },
    "signatures": [
      {
        "role": "author",
        "signer": { "name": "Author Name", "did": "did:web:author.example.com" },
        "algorithm": "Ed25519",
        "scope": "full-archive",
        "timestamp": "2026-04-24T14:30:00Z",
        "signature": "ZXhhbXBsZQ=="
      },
      {
        "role": "reviewer",
        "signer": { "name": "Peer Reviewer", "did": "did:web:reviewer.example.org" },
        "algorithm": "Ed25519",
        "scope": "manifest-only",
        "timestamp": "2026-04-24T16:00:00Z",
        "prev_signature": "sha256:020b1860e9a78f004214421ac21c3ae64023469147845869d0cf17a716aae8d9",
        "signature": "ZXhhbXBsZQ=="
      }
    ],
    "permissions": {
      "allow_external_links": true,
      "allow_external_images": false,
      "allow_scripts": true,
      "allow_kernels": false,
      "script_sandbox": "strict"
    }
  },

  "extensions": {},
  "custom": {}
}
```

### 3.2 Required Fields

```json
{
  "mdz_version": "2.0.0",
  "document": {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "title": "Document Title",
    "created": "2026-01-01T00:00:00Z",
    "modified": "2026-01-01T00:00:00Z"
  },
  "content": {
    "entry_point": "document.md"
  }
}
```

### 3.3 Minimal Valid v2.0 Manifest

```json
{
  "mdz_version": "2.0.0",
  "document": {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "title": "My Document",
    "created": "2026-04-24T12:00:00Z",
    "modified": "2026-04-24T12:00:00Z"
  },
  "content": { "entry_point": "document.md" }
}
```

### 3.4 Backward Compatibility with v1.1

Readers MUST recognize v1.1 and process v1.x using the corresponding
[earlier schema](manifest.schema.json) and ordering rules. Follow the
[compatibility rules](compatibility.md) before schema dispatch. Reject
ambiguous version fields and preserve the original values for integrity
checks. Unsupported versions MUST NOT be reported as valid v2.0.

A v1.1 reader can require changes to read a v2.0 document. Follow §21
when creating a v2.0 revision.

### 3.5 Field Definitions — Deltas from v1.1

This section lists only fields **added** in v2.0. For unchanged fields see v1.1 §3.4.

#### 3.5.1 Root Fields (additions)

| Field   | Type   | Section |
| ------- | ------ | ------- |
| *(none at root — additions are under existing sections)* | | |

#### 3.5.2 Document Fields (additions)

| Field             | Type         | Description                                                  |
| ----------------- | ------------ | ------------------------------------------------------------ |
| `content_id`      | string       | Content-addressed identifier of the document (see §9)        |
| `profile`         | URI string   | Profile URL defining document type requirements (see §13)    |
| `derived_from`    | array        | Source documents this was derived from (see §15)             |
| `accessibility`   | object       | Document-level accessibility metadata (see §14)              |

#### 3.5.3 Content Fields (additions)

| Field             | Type         | Description                                                  |
| ----------------- | ------------ | ------------------------------------------------------------ |
| `includes`        | array        | Transclusion targets the document depends on (see §12)       |
| `locales`         | object       | Multi-locale content bundle (see §8)                         |
| `variants`        | array        | Document-level variants for different audiences (see §17)    |

#### 3.5.4 Asset Fields (additions on every asset type)

| Field           | Type         | Description                                                    |
| --------------- | ------------ | -------------------------------------------------------------- |
| `content_hash`  | string       | Algorithm and lowercase hexadecimal digest (§9.3)|
| `accessibility` | object       | Per-asset accessibility metadata (see §14)                     |
| `variants`      | array        | Resolution/format alternatives for responsive delivery (§17)   |
| `locales`       | array        | Per-locale alternatives (e.g., translated alt-text, §8)        |

#### 3.5.5 Security Fields (changes)

- `signature` (singular) is DEPRECATED in favor of `signatures[]` (array).
  v2.0 readers MUST accept either form alone. New signatures use `signatures[]`.
- New `signatures[].role`, `signatures[].signer.did`, `signatures[].scope`.

#### 3.5.6 History Fields (additions)

| Field        | Type   | Description                                          |
| ------------ | ------ | ---------------------------------------------------- |
| `graph_file` | string | Path to fork/merge DAG (see §15)                     |

#### 3.5.7 Interactivity Fields (additions)

| Field     | Type   | Description                                          |
| --------- | ------ | ---------------------------------------------------- |
| `kernels` | array  | Declared computational-cell kernels (see §11)        |

---

## 4. Markdown Content

### 4.1 Base Syntax

MDZ documents use CommonMark 0.31+ with recommended extensions: tables, strikethrough, autolinks, task lists, footnotes, math, definition lists, attributes, alignment (see v1.1 §4.4). v2.0 adds:

- **include** — transclusion directive (§12)
- **cell** — computational code cells (§11)
- **locales** — locale-aware Markdown content (§8)
- **variants** — audience-specific content variants (§17)

### 4.2 Asset Linking

Images via `![alt](path)`; links via `[text](path)`; reference-style and extended directives all work as in v1.1. See v1.1 §4.2.

### 4.3 Standard Directives

v1.1 directives (`::video`, `::audio`, `::model`, `::embed`, `::data`, `::figure`, `::note`, `::details`, `::toc`) are **all retained**. v2.0 adds:

| Directive  | Purpose                    | Section |
| ---------- | -------------------------- | ------- |
| `::include`| Transclusion               | §12     |
| `::cell`   | Computational code cell    | §11     |

### 4.4 Block Attributes and Alignment

All of §4.4 from v1.1 is retained verbatim: shorthand `{:.center}`, block attributes `{.class #id key="value"}`, container blocks `:::{.align-center}` (3+ colons), precedence rules (inline > block > container), graceful degradation.

### 4.5 Graceful Degradation (extended)

Beyond v1.1's rules, v2.0 degradations:

| Extended Syntax                  | Fallback Rendering                                                     |
| -------------------------------- | ---------------------------------------------------------------------- |
| `::include[path="appendix.md"]`              | Link: "[Included: target]"                                             |
| `::cell{language=python}`        | Fenced code block (language tag preserved)                             |
| Locale-specific content          | Default locale's content                                               |
| Variants                         | Main entry point or primary asset path                                 |
| Accessibility long-description   | Alt-text (always present for images)                                   |

---

## 5. Version History

Unchanged from v1.1 baseline; §15 extends with multi-parent versions and the fork graph.

---

## 6. Annotation System

Unchanged from v1.1. Annotations continue to use the W3C Web Annotation Data Model. v2.0 adds no new motivations; implementers MAY use custom motivations via the `@context` mechanism.

---

## 7. Security Considerations

Retains all v1.1 requirements. v2.0 adds:

- **Multi-signature chains** (§16) — `security.signatures[]`
- **DID-based signer identity** (§16) — `signer.did`
- **Content-addressed integrity** (§9) — `content_hash` supersedes `checksum`
- **Kernel sandboxing** (§11) — same rules as script sandboxing apply to kernel execution
- **Transclusion trust** (§12) — transcluded content MUST be hash-pinned or marked untrusted

Readers MUST treat archives as untrusted. Set limits on member count,
expanded size, recursion and resource use before processing. Reject
unsafe archive names, duplicate entries and unsupported compression.
Do not trust a filename, a media type or a manifest claim to establish
origin. A digest can detect changes against a known value. A digest
stored alongside the data cannot establish the identity of the author.

---

## 8. Internationalization

### 8.1 Overview

v2.0 supports multi-locale content bundling: a single archive can carry
content in multiple languages with language-aware asset alternatives
and deterministic locale-fallback resolution.

### 8.2 The `content.locales` Object

```json
{
  "content": {
    "entry_point": "document.md",
    "locales": {
      "default": "en-US",
      "available": [
        { "tag": "en-US", "entry_point": "document.md", "title": "Document Title" },
        { "tag": "es-ES", "entry_point": "locales/es/document.md", "title": "Título del Documento" },
        { "tag": "ja-JP", "entry_point": "locales/ja/document.md", "title": "文書タイトル" }
      ],
      "fallback": ["en-US"]
    }
  }
}
```

| Field       | Type    | Required | Description                                                     |
| ----------- | ------- | -------- | --------------------------------------------------------------- |
| `default`   | string  | YES      | BCP 47 tag of the default locale                                 |
| `available` | array   | YES      | One entry per supported locale                                   |
| `fallback`  | array   | NO       | Ordered fallback chain when no exact match found               |

Each entry in `available[]`:

| Field          | Type   | Required | Description                                         |
| -------------- | ------ | -------- | --------------------------------------------------- |
| `tag`          | string | YES      | BCP 47 language tag                                  |
| `entry_point`  | string | YES      | Path to that locale's `document.md`                  |
| `title`        | string | NO       | Localized document title                             |
| `cover_image`  | string | NO       | Localized cover image (may reuse default)            |

### 8.3 Asset Locale Alternatives

Any asset MAY carry a `locales[]` array with per-locale alternatives:

```json
{
  "path": "assets/images/chart.png",
  "locales": [
    { "tag": "en-US", "path": "assets/images/chart.png" },
    { "tag": "ja-JP", "path": "assets/images/chart.ja.png" }
  ]
}
```

Caption entries identify language with `language`. A transcript or
description path alone carries no language metadata.

### 8.4 Locale Resolution

Locale tags use the subset of BCP 47 accepted by the schema. Tags in
each list of alternatives MUST be unique ignoring ASCII case.
`default` MUST match an entry in `available` ignoring case.

A viewer offering locale selection MUST try, in order, the user's
explicit preference, browser or system languages in preference order,
the declared `fallback` list, then `default`. For each preference,
try an exact case-insensitive match, then the first declaration whose
tag starts with the preference followed by a hyphen. If neither matches,
remove the last hyphen and subtag and repeat until exhausted. For example,
`es-MX` can select `es-ES` through `es`. A viewer without preference
support uses `default`.

### 8.5 Conformance

- Viewers at capability Level ≥ 0 MUST accept multi-locale documents and render at least the `default` locale.
- Viewers at Level ≥ 2 SHOULD respect user locale preference.
- Writers SHOULD include `default` in `fallback` for maximal compatibility.

---

## 9. Content-Addressed Storage

### 9.1 Overview

Assets MAY be stored under content-addressed paths (`assets/by-hash/<algo>/<digest>`) in addition to or instead of human-readable paths. This enables deduplication within a document, cryptographic content binding, and cross-document transclusion.

### 9.2 Layout

```
assets/
├── by-hash/
│   └── sha256/
│       ├── a3f2b8c9d4e5...          # Raw content-addressed files
│       └── b4e3c9d0e1f2....mp4      # Extension optional, advisory only
└── images/
    └── figure-01.png                 # Human-readable file with the same bytes
```

An entry under `assets/by-hash/<algo>/<digest>` MUST match the indicated
digest of its uncompressed bytes. An optional filename extension follows
the digest. A writer MAY reference this path directly. When a writer
also supplies a human-readable copy of that asset, the two files MUST
be byte-identical. ZIP symbolic links have no alias semantics.

### 9.3 `content_hash` on Assets

Every asset MAY carry a `content_hash` field:

```json
{
  "path": "assets/images/figure-01.png",
  "content_hash": "sha256:a3f2b8c9d4e50000000000000000000000000000000000000000000000000000"
}
```

Hash the uncompressed file bytes exactly as stored. The encoding is the
lowercase algorithm name, a colon and the full lowercase hexadecimal
digest. SHA-256 (`sha256`) and BLAKE3 with 32 output bytes (`blake3`)
use 64 hex digits. SHA-512 (`sha512`) uses 128. When present,
`size_bytes` is the uncompressed length in bytes. A variant's digest
applies to its own file.

#### 9.3.1 Deprecated `checksum` alias

Writers SHOULD include `content_hash` on each asset. Readers MUST
accept the deprecated `checksum` spelling on input. When both occur,
their values MUST be identical. A validator SHOULD warn about an asset
with only `checksum` in a v2.0 document. Use `content_hash` for new output.

### 9.4 `document.content_id`

This optional field identifies the uncompressed bytes of the file at
`content.entry_point` using §9.3. Compute it before decoding text,
removing a byte order mark or changing line endings. Locale, variant,
metadata, ZIP compression and entry order do not change the input.
This value alone cannot authenticate the document or cover its assets.

```json
{
  "document": {
    "content_id": "sha256:e7c4e9190a40e6dccca93690516a6a47d3a63acde899ba5f25604c55ffb9ffb7"
  }
}
```

### 9.5 Verification

A verifier MUST report any digest mismatch and MUST distinguish an
unsupported algorithm from successful verification. A reader that
cannot verify a digest MAY display content under its untrusted-content
policy. It MUST NOT claim successful verification.

### 9.6 `security.integrity.manifest_checksum`

To calculate this optional digest, remove only the `manifest_checksum`
member from a copy of the original parsed manifest. Preserve its parent
objects (even if empty), signature entries, original field spellings
and every other value. Serialize that copy using [RFC 8785 JSON
Canonicalization Scheme](https://www.rfc-editor.org/rfc/rfc8785) (JCS),
encode it as UTF-8 without a BOM and hash those bytes per §9.3.
If `security.integrity.algorithm` is present it MUST match the digest
prefix. Compute the checksum after adding any signatures. Reject
ambiguous JSON such as duplicate member names for JCS verification.

The [test vector](integrity-vectors.json) gives a complete manifest,
the exact UTF-8 file strings, the expected JCS string, and an independent
chain link (§16.3.1). Encode the decoded strings without adding a newline.

---

## 10. Streaming and Delivery

### 10.1 Overview

ZIP supports random access via its central directory, but practical streaming requires small-and-critical entries to appear first in the local-file-header order so a viewer can render text while media downloads.

### 10.2 Normative Ordering

Writers MUST put `manifest.json` first in the ZIP local file headers.
The following groups then occur in this relative order.

1. The primary `content.entry_point`, then all other locale and variant
   entry points. Write shared targets once.
2. Files under `styles/`, sorted by path in ascending Unicode scalar order.
3. `annotations/annotations.json`, if present.
4. Files under `assets/data/` and `assets/fonts/`.
5. Remaining files under `assets/`, ordered by nondecreasing uncompressed
   byte length. Writers SHOULD break ties by path for reproducibility.

The first matching group wins. Other members, including history and
auxiliary Markdown, MAY appear anywhere after the manifest. Directory
records after the manifest do not affect group order. Central-directory
order is irrelevant. A strict validator checks local header offsets.
A reader MAY recover unordered archives and SHOULD report the deviation.

### 10.3 Progressive Fetch Pattern

A client MAY begin with `Range: bytes=0-65535` and read the first
local header. Neither the complete manifest nor the central directory
is guaranteed to fit. Request more bytes as needed. For data descriptors
or random access, find the end-of-central-directory record at the
tail and fetch the directory. Check response ranges, entry offsets,
compressed and expanded sizes against the archive and resource limits.
If range requests are unavailable, use a bounded full download. Render
text before fetching optional media when feasible.

### 10.4 Conformance

- Writers MUST emit the normative ordering.
- Viewers MAY implement progressive fetch and SHOULD declare support when negotiating capabilities.
- A document with out-of-order entries is still valid (it's still a valid ZIP) but does not conform to v2.0's streaming requirement.

---

## 11. Computational Cells

### 11.1 Overview

A cell contains source and zero or more cached outputs. A reader can
show a notebook offline without starting a kernel. Unexecuted cells
can be distributed with source alone.

### 11.2 Syntax

````markdown
::cell{language="python" kernel="python3" execution_count=1}
```python
import numpy as np
x = np.linspace(0, 2*np.pi, 100)
y = np.sin(x)
print(y.mean())
```

::output{type="text"}
```
-1.0710910196693217e-17
```
::output{type="image" mime="image/png" src="assets/images/cell-1-fig.png"}
````

The outer `::cell{}` declares the cell. A single triple-backtick code
block holds at least one source line. Each following `::output{}`
MUST have a nonempty `type` and a fenced body or a nonempty `src`.
Closing fences are required. An `execution_count`, if present, MUST
be a non-negative integer.

### 11.3 Cell Attributes

| Attribute          | Description                                               |
| ------------------ | --------------------------------------------------------- |
| `language`         | Source language (python, r, julia, sql, bash, etc.)       |
| `kernel`           | Kernel ID referenced in `interactivity.kernels[]`         |
| `execution_count`  | Monotonic per-kernel execution ordinal                    |
| `frozen`           | Boolean: if true, re-execution is DISALLOWED              |
| `hash`             | Hash of source — invalidates cached output if source changes |

### 11.4 Output Blocks

| Output Type  | `type` value | Description                                      |
| ------------ | ------------ | ------------------------------------------------ |
| Text         | `"text"`     | Plain text output (stdout, return value)         |
| Error        | `"error"`    | Traceback / error output                         |
| Image        | `"image"`    | Rendered image; use `src` and `mime`             |
| HTML         | `"html"`     | Rich HTML output (sanitized by viewer)           |
| JSON         | `"json"`     | Structured data output                           |
| MIME         | `"mime"`     | Any other MIME type                              |

Inline output is literal data. Readers MUST sanitize HTML before display
and MUST NOT interpret cached output as executable instructions.
A reader MAY show unsupported output as escaped text or a labelled
reference to the archived file.

### 11.5 Kernel Specs

`interactivity.kernels[]`:

```json
{
  "id": "python3",
  "spec_path": "kernels/python3.json",
  "language": "python",
  "version": "3.11",
  "requirements": ["numpy>=1.25", "matplotlib>=3.8"]
}
```

The file at `spec_path` follows the Jupyter kernelspec convention.

### 11.6 Conformance

- Viewers MUST render cached outputs or provide a safe fallback (§19.2).
- Viewers at Levels 0 and 1 MUST NOT execute cells. Higher levels MAY
  execute only with a verified, trusted signature covering the code,
  `security.permissions.allow_kernels` set to true and explicit user consent.
  A frozen cell MUST NOT run. Opening a document MUST NOT execute code.
- Writers SHOULD cache the results of executed cells. They SHOULD remove
  stale outputs when editing the corresponding source.

These execution rules apply to viewing distributed content. Editors
MAY offer a separate authoring action for running explicitly selected
source in an isolated environment. This action requires informed user
consent and MUST NOT grant a document permission to run on open, in a
preview or during export.

---

## 12. Transclusion

### 12.1 Overview

v2.0 introduces the `::include` directive for embedding content from another file (within the same archive) or from a sibling MDZ document (external).

### 12.2 Syntax

```markdown
<!-- Include a local file -->
::include[path="appendix.md"]

<!-- Include a fragment (heading-anchored) from a local file -->
::include[path="chapter-2.md" fragment="#section-3"]

<!-- Include from an external MDZ document (hash-pinned) -->
::include[target="mdz://urn:mdz:doc:shared-legal/document.md#preamble"]{content_hash="sha256:abc0000000000000000000000000000000000000000000000000000000000000"}
```

### 12.3 Declaration in Manifest

Writers SHOULD declare includes in `content.includes[]`. The `id`
values MUST be unique. A declaration alone never grants permission
to fetch content. An example declaration follows.

```json
{
  "content": {
    "includes": [
      { "id": "legal-preamble", "target": "mdz://urn:mdz:doc:shared-legal/document.md#preamble", "content_hash": "sha256:abc0000000000000000000000000000000000000000000000000000000000000" }
    ]
  }
}
```

### 12.4 Resolution Rules

1. A local `path` or relative `target` MUST resolve from the archive root
   and obey §2.3. A fragment identifies a section within that file.
2. `mdz://<doc-id>[/<path>][#<fragment>]` identifies an external MDZ
   document by ID. An omitted path means its primary entry point.
3. External MDZ and HTTPS targets require local policy approval and
   `security.permissions.allow_external_includes` (default false).
   Readers MUST NOT fetch an untrusted include automatically. A pin
   covers all target file bytes before fragment selection (§9.3).
   Verify it before embedding. A failed pin or a conflicting declaration
   MUST yield a safe fallback.
4. Reject cycles. Allow at most eight nested inclusions, counting the
   first inclusion as one. Viewers MAY lower this limit.

### 12.5 Fragment Selectors

A fragment selects the named heading and its descendants, ending before
the next heading of equal or smaller depth. For the default
`commonmark-slug` scheme use the explicit heading ID if present.
Otherwise lowercase the heading's visible text, retain Unicode letters,
marks, numbers, underscores, hyphens and whitespace, trim it and replace
whitespace runs with one hyphen. Append `-1`, `-2` and so on to avoid
collisions with earlier headings. A missing section or unsupported
`rendering.fragment_scheme` requires a fallback.

### 12.6 Conformance

- Viewers MUST provide a labelled link or inert text describing an unresolved include.
- Viewers at Level ≥ 2 MUST resolve internal includes; MAY resolve external includes subject to security policy.
- Writers MUST pin external includes with `content_hash` or leave them untrusted (`trusted` defaults to false).

---

## 13. Document Profiles

### 13.1 Overview

The [profile schema](profile.schema.json) defines the machine-readable format for profiles. A valid profile describes requirements. Individual tools must state which rules they enforce.

A **profile** declares machine-checkable structural requirements for a
specific document type (scientific paper, recipe, API reference,
contract, etc.). Profiles enable domain-specific validation beyond
"is this valid Markdown?"

### 13.2 Declaration

```json
{
  "document": {
    "profile": "https://mdz-format.org/profiles/scientific-paper/v1"
  }
}
```

### 13.3 Profile Document Format

A profile describes required fields and extensions. For example, this
is a complete minimal profile for an article with an author.

```json
{
  "$schema": "https://mdz-format.org/schemas/profile.schema.json",
  "id": "https://example.org/profiles/article/v1",
  "name": "Article",
  "version": "1.0.0",
  "required_manifest_fields": ["document.authors"],
  "required_extensions": [],
  "validation_rules": [
    { "rule": "min_authors", "value": 1 }
  ]
}
```

Profile identifiers are stable identifiers. Readers can resolve the
five bundled profiles locally. Tools checking only a subset of a
profile's rules MUST identify that subset and MUST NOT report full
conformance based solely on field presence.

### 13.4 Reference Profiles (mdz-format.org/profiles/)

This edition includes five [reference profiles](profiles/).

- `mdz-core/v1` — baseline archive structure
- `mdz-advanced/v1` — integrity, signatures and provenance
- `scientific-paper/v1` — article structure, references and data availability
- `api-reference/v1` — overview, authentication, endpoints, errors, examples, rate-limits
- [`mathts-workbook/v1`](profiles/mathts-workbook-v1.md) — one original MathTS YAML workbook and its static source preview

Additional community profiles (recipe, contract, slide-deck, etc.) MAY be registered.

### 13.5 Conformance

- Profiles are OPTIONAL.
- Viewers that support profiles SHOULD validate documents against their declared profile and surface warnings.
- Writers SHOULD include a reference profile for discoverable document types.

---

## 14. Rich Accessibility Model

### 14.1 Overview

v1.1 supported only `alt_text` on images and `captions[]` on video. v2.0 elevates accessibility to a top-level concern with per-document and per-asset metadata mirroring EPUB 3 Accessibility guidelines.

### 14.2 Document-Level `document.accessibility`

```json
{
  "document": {
    "accessibility": {
      "summary": "All video includes captions and audio descriptions. Images have long descriptions. Math equations include MathML fallbacks.",
      "reading_level": "grade-11",
      "content_warnings": ["medical-imagery", "loud-audio"],
      "features": [
        "captions",
        "audio-description",
        "sign-language",
        "long-description",
        "mathml",
        "structural-navigation"
      ],
      "hazards": [],
      "api_compliance": ["WCAG-2.2-AA"]
    }
  }
}
```

Feature vocabulary aligns with [EPUB Accessibility 1.1](https://www.w3.org/TR/epub-a11y-11/).

### 14.3 Per-Asset `accessibility` Object

Each asset type MAY carry an `accessibility` object. Common fields:

| Field                     | Applies to     | Description                                              |
| ------------------------- | -------------- | -------------------------------------------------------- |
| `long_description`        | image, figure  | Inline extended description (Markdown)                    |
| `long_description_path`   | image, figure  | Path to external long-description Markdown file           |
| `audio_description_track` | video          | Path to audio description track (MP3/WebM)                |
| `sign_language_track`     | video          | Path to sign-language interpretation video                |
| `extended_descriptions`   | video          | Path to extended-description VTT                          |
| `transcript`              | audio, video   | Path to text transcript (already in v1.1)                 |
| `mathml`                  | math directive | Inline MathML representation of LaTeX/TeX                 |
| `sonification`            | data           | Path to audio representation of data (charts → sound)     |
| `tactile_alternative`     | image, model   | Path to tactile/braille description                       |

### 14.4 Math Accessibility

Math directives SHOULD include a MathML alternative:

```markdown
::math[tex="E = mc^2" mathml="<math><mi>E</mi><mo>=</mo><mi>m</mi><msup><mi>c</mi><mn>2</mn></msup></math>"]
```

When MathML is absent, viewers MUST provide at least the source TeX as accessible text.

### 14.5 Conformance

- Writers targeting WCAG 2.2 AA MUST populate `document.accessibility.features` honestly.
- All viewers MUST expose essential metadata (§19.3). Level 3 and above MUST also provide access to the complete accessibility declaration.
- Claims in `api_compliance` without matching feature declarations MAY be flagged as invalid by validators.

---

## 15. Provenance and Fork Graph

### 15.1 Overview

v1.1 version history is strictly linear (each version has one `parent_version`). v2.0 supports forks, merges, and upstream-derivation chains.

### 15.2 `document.derived_from[]`

```json
{
  "document": {
    "derived_from": [
      { "id": "urn:mdz:doc:upstream-abc", "version": "2.1.0", "relation": "fork" },
      { "id": "urn:mdz:doc:other-branch-xyz", "version": "1.3.2", "relation": "merge-source" }
    ]
  }
}
```

| `relation` value    | Meaning                                                          |
| ------------------- | ---------------------------------------------------------------- |
| `fork`              | Independent divergence from an upstream                          |
| `merge-source`      | Merged in content from this source                               |
| `translation-of`    | Translation derived from the source document                     |
| `derivative-work`   | Substantially reworked from this source (legal/copyright scope)  |

### 15.3 Multi-Parent Versions in `versions.json`

v1.1's single `parent_version` is extended to `parent_versions` (array). Viewers MUST accept either.

```json
{
  "version": "2.0.0",
  "timestamp": "2026-04-24T14:30:00Z",
  "parent_versions": ["1.5.0", "1.5.0-feature-branch"],
  "message": "Merged feature branch"
}
```

### 15.4 Optional `history/graph.json`

The optional graph MUST be an object with `nodes` and `edges` arrays.
Every node MUST have a unique nonempty string `id`. Edges MUST use
`from` and `to` IDs and form a directed acyclic graph.
Each edge MUST reference two existing nodes and point from parent
to child. A minimal fork and merge example follows.

```json
{
  "schema_version": "1.0.0",
  "nodes": [
    { "id": "v1.0.0", "version": "1.0.0", "timestamp": "2026-04-01T00:00:00Z" },
    { "id": "v1.5.0-feature", "version": "1.5.0-feature-branch", "timestamp": "2026-04-14T00:00:00Z" },
    { "id": "v2.0.0", "version": "2.0.0", "timestamp": "2026-04-24T14:30:00Z" }
  ],
  "edges": [
    { "from": "v1.0.0", "to": "v1.5.0-feature", "type": "fork" },
    { "from": "v1.0.0", "to": "v2.0.0", "type": "merge" },
    { "from": "v1.5.0-feature", "to": "v2.0.0", "type": "merge" }
  ]
}
```

### 15.5 Conformance

- Writers MAY use either `parent_version` (string, v1.1-compatible) or `parent_versions` (array, v2.0-preferred).
- Viewers MUST accept both.
- The `graph.json` file is OPTIONAL; when present, `history.graph_file` MUST point at it.

---

## 16. Multi-Signature + Decentralized Identity

### 16.1 Overview

v1.1's single `security.signature` is replaced with `security.signatures[]`, enabling multi-party attestation (author + reviewer + publisher + notary) and decentralized signer identity via W3C DIDs.

### 16.2 `security.signatures[]`

This section defines the interchange of signature metadata and the
chain check. It does not standardize a signing payload or trust policy.
The following signature values are placeholders. They establish no
identity or authenticity.

```json
{
  "security": {
    "signatures": [
      {
        "role": "author",
        "signer": { "name": "Alice", "did": "did:web:alice.example.com", "key_id": "k1" },
        "algorithm": "Ed25519",
        "scope": "full-archive",
        "canonicalization": "jcs",
        "timestamp": "2026-04-24T14:30:00Z",
        "signature": "ZXhhbXBsZQ=="
      },
      {
        "role": "reviewer",
        "signer": { "name": "Bob", "did": "did:web:reviewer.example.org" },
        "algorithm": "Ed25519",
        "scope": "manifest-only",
        "canonicalization": "jcs",
        "timestamp": "2026-04-24T16:00:00Z",
        "prev_signature": "sha256:47e56b523b987cc93f24d84221be369130e713f07eb54111bf468ff2ee3eda87",
        "signature": "ZXhhbXBsZQ=="
      }
    ]
  }
}
```

| Field              | Description                                                                 |
| ------------------ | --------------------------------------------------------------------------- |
| `role`             | One of: `author`, `reviewer`, `editor`, `publisher`, `notary`, or custom URI |
| `signer`           | Identity object with `name` + OPTIONAL `did` / `email` / `url` / `key_id`    |
| `algorithm`        | `Ed25519` (preferred), `RS256`, `ES256`                                      |
| `scope`            | `manifest-only` \| `manifest-and-content` \| `full-archive`                  |
| `canonicalization` | `jcs` (JSON Canonicalization Scheme, RFC 8785) for manifest hashing         |
| `timestamp`        | ISO 8601 timestamp when signed                                              |
| `signature`        | Base64-encoded signature bytes                                              |
| `revocation_url`   | OPTIONAL: URL to check for revocation                                       |

### 16.3 Signature Chains

The two signature forms are mutually exclusive. The plural form is a
nonempty, ordered array. The first entry MUST omit `prev_signature`.
Each subsequent entry MUST set it to the §16.3.1 digest of the immediately
preceding entry. Never sort the entries before checking the chain.

#### 16.3.1 Chain hash construction (v2)

`prev_signature` is the SHA-256, hex-encoded with the `sha256:` prefix, of the following byte sequence:

```
b"mdz-sig-chain-v2|" || canonical_json(prev_entry)
```

Where `canonical_json(prev_entry)` is the UTF-8 JSON encoding of:

```json
{
  "algorithm": "<prev_entry.algorithm>",
  "signature": "<prev_entry.signature>",
  "signer_did": "<prev_entry.signer.did>",
  "timestamp": "<prev_entry.timestamp>"
}
```

Serialize these four string fields using JCS in the order shown,
with absent fields set to the empty string and no Unicode normalization.
Use the literal domain tag above with no trailing space or newline.
Earlier hashes covering just the signature value MUST NOT pass a v2
chain check. The [test vector](integrity-vectors.json) includes a previous
entry with no timestamp and its expected `prev_signature`.

A chain check binds only this four-field projection. It cannot prove
authorship, timestamp validity, completeness, coverage or trust. See
`sigChainPrevHashV2` in `cli/src/commands/verify.ts` and
`sig_chain_prev_hash_v2` in `bindings/rust/src/lib.rs`.

### 16.4 DID Support

Signer identities MAY be DIDs (Decentralized Identifiers per W3C
DID-Core). Viewers MAY resolve DIDs to verify public keys via the
DID method's resolver.

### 16.5 Backward Compat

- `security.signature` (singular v1.1 field) is DEPRECATED but still accepted.
- A reader MAY display a v1.1 signer as legacy metadata. It MUST NOT
  infer a verified scope, role or identity from that field.

### 16.6 Conformance

- New signature entries MUST include `role`, `signer.name`, `algorithm`
  and `signature`. Encode signature bytes in standard padded Base64.
- A verifier needs an agreed signing profile specifying the exact bytes
  covered by each scope, signature encoding and key trust policy. A reader
  without that profile or a trusted key MUST label the result unverified.
  It MUST NOT display a signed or trusted indicator based on structural
  validity, a matching digest or the presence of a DID.
- Readers SHOULD display all declared signers, roles, scopes and verification
  outcomes. [Detached annotation signatures](annotations.md) are independent
  of archive signatures.

---

## 17. Responsive Variants + Content Negotiation

### 17.1 Overview

v2.0 introduces two forms of variant selection:

- **Asset variants** — per-asset alternatives for different resolutions, formats, or media conditions (think HTML `<picture>` / `srcset`).
- **Document variants** — entire alternative `document.md` files for different audiences (short vs. long, technical vs. layperson).

### 17.2 Asset Variants

Every asset MAY have a `variants[]` array:

```json
{
  "path": "assets/images/hero.png",
  "mime_type": "image/png",
  "variants": [
    {
      "path": "assets/images/hero@2x.png",
      "density": "2x",
      "width": 3840,
      "height": 2160
    },
    {
      "path": "assets/images/hero.avif",
      "mime_type": "image/avif",
      "formats": ["avif"],
      "size_bytes": 84000
    },
    {
      "path": "assets/images/hero-mobile.png",
      "media_conditions": "(max-width: 600px)",
      "width": 800
    }
  ]
}
```

Viewers select the best variant per:

1. Explicit user preference (e.g., "save data" mode)
2. `media_conditions` matching viewport
3. `formats` — prefer newer/smaller formats the viewer supports
4. `density` for display-density matching
5. Default asset `path` as fallback

### 17.3 Document Variants

`content.variants[]`:

```json
{
  "content": {
    "variants": [
      { "id": "default", "entry_point": "document.md", "audience": "general" },
      { "id": "short", "entry_point": "variants/short/document.md", "audience": "executive-summary" },
      { "id": "technical", "entry_point": "variants/technical/document.md", "audience": "specialist" }
    ]
  }
}
```

Variant IDs MUST be unique nonempty strings. A viewer offering variant
selection tries an explicit ID first, then the ID `default`, then the
first listed variant. Without a match or variant support the primary
entry point remains usable.

### 17.4 Combining with Locales

1. Select the locale per §8.4.
2. Document variants apply to the default locale or a document with no
   locale bundle. For any other locale keep the localized entry point.
3. For an asset, prefer a matching locale alternative. Otherwise select a
   supported variant appropriate for the media conditions, MIME type and
   pixel density. Keep the primary asset as fallback.

### 17.5 Conformance

- Writers MAY provide variants.
- Viewers at Level ≥ 2 SHOULD respect `media_conditions` and `formats`.
- Viewers that do not support variants MUST fall back to the default asset path.

---

## 18. MIME Types and File Associations

Use the extension `.mdz` and the proposed media type
`application/vnd.mdz-container+zip`. The ZIP signature alone is insufficient
for identification. Check the root manifest and version before opening.
See v1.1 §8 for the embedded media type inventory and the
[compatibility rules](compatibility.md) for older input.

---

## 19. Viewer Implementation Guidelines

### 19.1 Capability Levels (updated for v2.0)

| Level | Name          | Capabilities                                                                                |
| ----- | ------------- | ------------------------------------------------------------------------------------------- |
| 0     | Basic         | Markdown rendering, standard images, default locale                                         |
| 1     | Media         | Level 0 + video/audio playback, PDF embedding, cached cell outputs                          |
| 2     | Interactive  | Level 1 + 3D models, data visualization, scripts, variants, locale preference, local includes    |
| 3     | Collaborative | Level 2 + annotations, version history, real-time sync, accessibility surfacing             |
| 4     | Advanced      | Level 3 + alignment attributes, custom styling, external include policy, signature verification  |
| 5     | Notebook      | Level 4 + kernel execution, live cell re-run, fork graph visualization                      |

### 19.2 Graceful Degradation (unchanged baseline from v1.1)

v1.1 rules retained. v2.0 additions:

- Unsupported locale → render default locale
- Unsupported variant → use the primary path for the selected locale
- Unsupported `::include` → show the labelled fallback (§12.6)
- Unsupported `::cell` → render source code as fenced code block with cached output inline
- Unsupported content-addressed path → use a declared identical human-readable copy if available
- Multi-signature → show the declared signers and their verification status (§16.6)

### 19.3 Accessibility (extends v1.1 §9.3)

Viewers MUST:

1. Support screen readers (proper ARIA attributes)
2. Respect user font size preferences
3. Support keyboard navigation
4. Provide alternative text for all images
5. Support captions/transcripts for audio/video
6. Surface `document.accessibility.features` and `content_warnings`
7. Offer to render long descriptions when present
8. Distinguish author claims in `api_compliance` from verified accessibility.
   Flag missing resources for declared features. A successful structural
   check alone cannot demonstrate WCAG compliance.

---

## 20. Conformance

### 20.1 Document Conformance

A conforming v2.0 MDZ document MUST:

1. Be a valid ZIP archive.
2. Contain `manifest.json` at the root with all required fields (§3.2).
3. Contain the primary entry point and every declared locale and variant entry point.
4. Use valid paths for all members and resolve the declared assets (§2).
5. Emit the normative archive ordering (§10.2).
6. Use valid v1.1-style attribute syntax for alignment.

A conforming v2.0 MDZ document SHOULD:

1. Include `content_hash` for all assets.
2. Include `document.accessibility.features` matching the actual content.
3. Declare all transclusion targets in `content.includes[]`.
4. Include a cached output for every `::cell` (graceful degradation).
5. Use `signatures[]` instead of deprecated `signature`.

### 20.2 Viewer Conformance

A conforming v2.0 viewer MUST:

1. Parse and validate `manifest.json` using §3 and the applicable schema.
2. Render CommonMark markdown including the v1.1 extensions.
3. Accept v1.1 documents (backward compat).
4. Provide graceful degradation for unsupported features.
5. Never execute scripts or cell kernels without explicit user consent.
6. Support at minimum the default locale.

A conforming v2.0 viewer SHOULD:

1. Respect user locale preference (§8.4).
2. Offer signature verification when the applicable signing profile is supported (§16.6).
3. Display `document.accessibility` information.
4. Resolve internal transclusions (§12.4).
5. Fall back gracefully on unsupported asset variants.

### 20.3 Conformance Testing

The [comprehensive example](../examples/v2/comprehensive.mdz) exercises
locales, content-addressed assets, cells, transclusion, profiles,
accessibility metadata, history, signature data and responsive variants.
Its illustrative signatures do not establish trust.

- [Schema and profile checks](../tests/v2.0/test_spec_examples.py) validate
  complete manifest examples, reference ZIPs and profile definitions.
- [Directive cases](../examples/v2/parser-fixtures/) and the
  [conformance corpus](../tests/conformance/) cover valid and invalid input.
- [Accessibility tests](../tests/accessibility/) exercise rendered documents.
- [Archive readers](../bindings/README.md) share positive and negative ZIP cases.
- [Detached annotation signatures](annotations.md) bind individual annotations
  to a revision independently of archive-level signatures.

Alignment fixture tests from v1.1 (`tests/alignment/`) MUST continue to pass against v2.0 viewers.

---

## 21. Migration Guide: v1.1 → v2.0

### 21.1 Reading existing archives

Keep v1.1 archives in their original version when only reading them.
The directive, alignment, block attribute and container syntax continues
to work. Follow the [reader compatibility rules](compatibility.md).

### 21.2 Creating a v2.0 revision

1. Preserve the original. Validate it under its original edition and
   verify protected bytes before making changes.
2. Write a canonical `mdz_version` of `"2.0.0"` in the new copy and
   update the schema URI if present. Check every local path and target.
3. Recompute asset hashes under `content_hash` and recalculate
   `document.content_id` if supplied. Check profiles, locale defaults
   and any accessibility declarations against the new content.
4. Obtain fresh signatures for changed signed content or clearly mark
   the new copy unsigned. Recompute the manifest checksum last (§9.6).
5. Order ZIP members per §10.2 and validate the resulting archive.

### 21.3 Compatibility limits

Changing the version string alone does not ensure conformance.
A v1.1 archive can use a different ZIP order or fields that require
migration. Readers of earlier 2.0 drafts may encounter unordered
archives, conflicting digests or obsolete chain links. Report these
conditions and preserve the original data. Never silently upgrade
a failed integrity check to a success.

---

## Appendix A: JSON Schema

The complete v2.0 JSON Schema for manifest validation is available at
[`manifest-v2.schema.json`](manifest-v2.schema.json). The v1.1 schema
remains available at [`manifest.schema.json`](manifest.schema.json).

## Appendix B: Examples

Reference implementations and example v2.0 documents are under
`examples/v2/` and `implementations/`.

## Appendix C: Changelog

### Version 2.0.0 (Release Candidate 1)

The [release notes](RELEASE-v2.0.md) record changes since the draft.

- **Added** internationalization (§8): `content.locales` multi-locale bundle, per-asset locale alternatives, locale fallback resolution
- **Added** content-addressed storage (§9): `assets/by-hash/` layout, `content_hash` on assets, `document.content_id`
- **Added** streaming-friendly archive ordering (§10): normative ZIP order, progressive-fetch pattern
- **Added** computational cells (§11): `::cell` directive, `::output` blocks, `interactivity.kernels[]`
- **Added** transclusion (§12): `::include` directive, `content.includes[]`, hash-pinned external includes
- **Added** document profiles (§13): `document.profile` URI, reference profiles registry
- **Added** rich accessibility model (§14): `document.accessibility` top-level, per-asset accessibility objects, MathML fallbacks, audio/sign-language tracks
- **Added** provenance and fork graph (§15): `derived_from[]`, multi-parent versions, optional `graph.json`
- **Added** multi-signature + DID identity (§16): `security.signatures[]` array, signature chains, DID-based signer identity
- **Changed (draft, 2026-05-01)** signature-chain `prev_signature` construction (§16.3.1) — domain-separated canonical encoding `b"mdz-sig-chain-v2|" || canonical_json({algorithm, signature, signer_did, timestamp})`. This replaces the earlier draft’s signature-only link.
- **Added** responsive variants (§17): asset `variants[]`, document `content.variants[]`, media-condition and format selection
- **Deprecated** asset `checksum` in favor of `content_hash` (both still accepted)
- **Deprecated** `security.signature` (singular) in favor of `security.signatures[]` (both still accepted)
- **Deprecated** single `parent_version` in favor of `parent_versions[]` array (both still accepted)
- **Updated** capability levels to include Level 5 (Notebook)
- **Updated** viewer conformance to require multi-locale support at Level ≥ 0

### Version 1.1.0 (Draft)

See [MDZ_FORMAT_SPECIFICATION_v1.1.md](MDZ_FORMAT_SPECIFICATION_v1.1.md).

---

## License

This specification is released under CC-BY-4.0 (Creative Commons
Attribution 4.0 International).
