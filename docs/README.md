# MDZ Development Guide

Welcome to the MDZ (Markdown Zipped Container) development documentation. This guide covers everything you need to build software that works with MDZ files.

## Who Is This For?

| Guide | Audience |
|-------|----------|
| [Implementation Guide](implementation-guide.md) | Developers creating MDZ readers/writers in any language |
| [Tool Builder Guide](tool-builder-guide.md) | Developers building converters, validators, and utilities |
| [Format Internals](format-internals.md) | Deep technical reference for the MDZ format structure |
| [Contributing](../CONTRIBUTING.md) | Contributors to the MDZ specification and reference implementations |

## Documentation index

| Document | What it holds |
|----------|---------------|
| [POSITIONING.md](POSITIONING.md) | One-page pitch: what MDZ is and is not |
| [COMPETITIVE.md](COMPETITIVE.md) | Comparison vs Quarto, Jupyter Book, Curvenote, Manubot, Stencila |
| [FUNDING.md](FUNDING.md) | Resourcing reality and funding options |
| [PARTNERSHIPS.md](PARTNERSHIPS.md) | Outreach plan for preprint servers and journals |
| [SUPPORT_MATRIX.md](SUPPORT_MATRIX.md) | Feature × implementation support, keyed by spec section |
| [implementation-guide.md](implementation-guide.md) | Building an MDZ reader or writer in any language |
| [tool-builder-guide.md](tool-builder-guide.md) | Building converters, validators and utilities |
| [format-internals.md](format-internals.md) | Deep format-structure reference |
| [format-internals/epub-mdz-fidelity.md](format-internals/epub-mdz-fidelity.md) | EPUB ↔ MDZ loss tables per direction |
| [for-authors/SUBMITTING.md](for-authors/SUBMITTING.md) · [for-authors/DOI.md](for-authors/DOI.md) | Authoring, ipynb+tex conversion, DOI workflows |
| [for-journals/EDITORIAL.md](for-journals/EDITORIAL.md) | Validation and JATS-XML production path |
| [for-reviewers/REPRODUCING.md](for-reviewers/REPRODUCING.md) | Re-executing cells and verifying provenance |
| [governance/](governance/) | CG charter, RFC process, release engineering, trademark |
| [rfcs/0000-v2-interoperability.md](rfcs/0000-v2-interoperability.md) · [rfcs/0001-mdz-canonical-names.md](rfcs/0001-mdz-canonical-names.md) | Draft RFCs under the RFC process |
| [security/CSP.md](security/CSP.md) · [security/SIGNATURE_TRUST.md](security/SIGNATURE_TRUST.md) · [security/THREAT_MODEL.md](security/THREAT_MODEL.md) | CSP profile, signature trust model, threat model |
| [decisions/content-addressing-evolution.md](decisions/content-addressing-evolution.md) | Content-addressing ADR (Q1 deferred to v3.0, Q2 rejected) |
| [proposals/streaming.md](proposals/streaming.md) | HTTP-Range streaming design; read side shipped, spec clause open |

Completed plans move to `docs/archive/` with a one-line evidence note.
No plan qualified for archiving as of 2026-12-28.

The normative specification lives in [`../spec/`](../spec/); the phase
plan is [`../ROADMAP.md`](../ROADMAP.md).

## Quick Orientation

MDZ is fundamentally simple: it's a **ZIP file** containing **Markdown** plus **assets**. Every implementation follows this pattern:

```
┌─────────────────────────────────────────────────────────────┐
│                     document.mdz (ZIP)                      │
├─────────────────────────────────────────────────────────────┤
│  manifest.json  ──→  Metadata, asset registry, settings    │
│  document.md    ──→  Primary content (CommonMark + ext)    │
│  assets/        ──→  Images, video, audio, 3D models, data │
└─────────────────────────────────────────────────────────────┘
```

## Minimum Viable Implementation

To read an MDZ file, you need:
1. A ZIP library
2. A JSON parser
3. A Markdown renderer (optional for extraction-only tools)

To write an MDZ file, you additionally need:
1. A way to generate UUIDs
2. Timestamp formatting (ISO 8601)

That's it. No special dependencies, no complex protocols.

## Implementation Maturity Levels

When building MDZ support, consider these tiers:

### Level 1: Basic Reader
- Extract ZIP contents
- Parse manifest.json
- Read document.md
- Resolve asset paths

### Level 2: Full Reader
- Render Markdown with extensions
- Display embedded images
- Handle extended directives (video, audio, 3D)
- Show annotations

### Level 3: Editor
- Create new documents
- Modify content and metadata
- Add/remove assets
- Manage version history

### Level 4: Collaboration Platform
- Real-time annotation sync
- Conflict resolution
- Version branching/merging
- Extension system

## Reference Implementations

| Language | Location | Features |
|----------|----------|----------|
| TypeScript | `implementations/typescript/mdz_format.ts` | Full read/write, browser + Node.js |
| Python | `implementations/python/mdz_format.py` | Document generation, validation |

Both implementations are well-documented and serve as authoritative examples.

## Key Decisions

When implementing MDZ support, you'll face these choices:

### ZIP Library
- **Requirement**: Must support DEFLATE compression
- **Browser**: JSZip, fflate, zip.js
- **Node.js**: adm-zip, yazl/yauzl, archiver
- **Python**: Built-in `zipfile` module
- **Go**: `archive/zip` standard library
- **Rust**: `zip` crate

### Markdown Parser
- **Requirement**: CommonMark 0.31+ compliance
- **Recommended extensions**: Tables, footnotes, task lists, strikethrough
- **Extended directives**: Custom handling for `::video`, `::audio`, `::model`, etc.

### Asset Handling
- **In-memory**: Load all assets into memory (simple, works for small docs)
- **Streaming**: Read assets on-demand (better for large documents)
- **Caching**: Cache extracted assets for repeated access

## Testing Your Implementation

### Validation Checklist

```
□ Can read manifest.json from ZIP root
□ Can read document.md (or custom entry_point)
□ Correctly resolves relative asset paths
□ Handles missing optional fields gracefully
□ Validates mdz_version field
□ Generates valid manifest when writing
□ Produces valid ZIP with DEFLATE compression
□ Uses forward slashes in all internal paths
□ Generates RFC 4122 UUIDs for document IDs
□ Formats timestamps as ISO 8601 UTC
```

### Test Files

Use `examples/example-document.mdz` as a reference test file. You can also:

1. Create test documents with the Python script
2. Open your output in the legacy web editor (`legacy/editor/index.html`)
   or the production viewer to verify
3. Use any ZIP utility to inspect structure

## Getting Help

- **Specification questions**: See [spec/MDZ_FORMAT_SPECIFICATION_v2.0.md](../spec/MDZ_FORMAT_SPECIFICATION_v2.0.md)
- **Implementation bugs**: Check the TypeScript/Python reference implementations
- **Format proposals**: Open an issue with the `specification` label

## Next Steps

Choose your path:

- **Building a new implementation?** → [Implementation Guide](implementation-guide.md)
- **Building a tool or converter?** → [Tool Builder Guide](tool-builder-guide.md)
- **Need deep technical details?** → [Format Internals](format-internals.md)
- **Contributing to this repo?** → [Contributing Guide](../CONTRIBUTING.md)
