# MDZ feature support matrix

**Phase 4.6.9 deliverable.** A single source of truth for "which
implementation supports which spec feature." Reviewers,
integrators, and downstream tool authors should consult this
document before assuming a behaviour.

> **Status:** auto-checked against `ROADMAP.md` `[x]` claims +
> source-citation gate (`tests/roadmap/check_cited_paths.py`),
> but the matrix itself is hand-maintained. Update this file in
> the same PR as the implementation change.

## Legend

| Symbol | Meaning |
|---|---|
| ✅ | Fully implemented + tested |
| 🟡 | Partial / behind a flag / known caveats |
| ❌ | Not implemented |
| — | Out of scope for this implementation |

Implementations covered:

| ID | Path | Role |
|---|---|---|
| **TS** | `implementations/typescript/mdz_format.ts` | Reference TypeScript writer + reader |
| **PY** | `implementations/python/mdz_format.py` | Python example writers and directive parser |
| **RS** | `bindings/rust/` | Rust binding (read + verify; no writer) |
| **VW** | `packages/mdz-viewer/` | `<mdz-viewer>` web component (read-only viewer) |
| **HV** | `packages/mdz-viewer-hosted/` | Cloudflare Worker hosting `<mdz-viewer>` |
| **CLI** | `cli/` | `mdz` command-line tool |
| **ED** | `editor-desktop/` | Electron editor (read + write) |
| **EXT** | `browser-extension/` | MV3 cross-browser extension |

## Manifest fields (spec §3)

| Field | Required | TS | PY | RS | VW | CLI | ED |
|---|---|---|---|---|---|---|---|
| `mdz_version` | MUST | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `document.id` | MUST | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `document.title` | MUST | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `document.created` | MUST | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `document.modified` | MUST | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `document.language` | SHOULD | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `document.authors[]` | SHOULD | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `document.license` | SHOULD | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `document.content_id` | optional | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `document.profile` | optional | ✅ | ✅ | 🟡 read | ✅ | ✅ | ✅ |
| `document.derived_from[]` | optional | ✅ | ✅ | 🟡 read | ✅ | ✅ | ✅ |
| `content.entry_point` | MUST | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `content.locales` | optional | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `assets.<category>[]` | optional | ✅ | ✅ | 🟡 read | ✅ | ✅ | ✅ |
| `interactivity.kernels[]` | optional | ✅ | ✅ | 🟡 read | ✅ | ✅ | ✅ Pyodide |
| `security.signatures[]` | optional | 🟡 chain | 🟡 example | 🟡 chain | 🟡 unverified | 🟡 chain | 🟡 preserves protected archives |
| `security.integrity.manifest_checksum` | optional | ✅ verify | 🟡 example | ✅ verify | ✅ verify | ✅ verify | 🟡 edit guard |
| `assets.<category>[].content_hash` (per-asset) | SHOULD | ✅ writes | ✅ writes | ✅ verify | ✅ verify | ✅ verify | ✅ writes |
| `history.snapshots` (delta-snapshots-v1) | optional | 🟡 read | 🟡 read | 🟡 read | ✅ read | ✅ read+write | ✅ read |

🟡 caveats:

- RS reads + types these fields but doesn't expose them through
  the type-safe API surface; they're available via `Manifest::extra`.
- Chain checks confirm §16.3.1 links. Archive signature values and signer
  identity remain unverified. The viewer labels declarations accordingly.
- ED supports [detached annotation signatures](../spec/annotations.md).
  It does not issue an archive-wide signature or establish signer identity.
- For the read-only Go, Swift and Kotlin APIs see [reader coverage](../bindings/README.md).

## Directives (spec §§4, 11–12 + `spec/grammar/mdz-directives.abnf`)

| Directive | TS | PY | VW | ED |
|---|---|---|---|---|
| `::cell{language=…}` | ✅ | ✅ | ✅ | ✅ + ▶ Run button |
| `::output{type=…}` | ✅ | ✅ | ✅ | ✅ |
| `::include[target=…]` | ✅ | ✅ | ✅ local files and heading fragments | ✅ picker |
| `::include` external URL + `content_hash` | ✅ | ✅ | 🟡 pin required, no network fetch | 🟡 picker UI |
| `::fig{id=…}` | ✅ | ✅ | ✅ + i18n labels | ✅ picker |
| `::eq{id=…}` | ✅ | ✅ | ✅ | ✅ picker |
| `::tab{id=…}` | ✅ | ✅ | ✅ | ✅ picker |
| `::ref[id]` cross-ref | ✅ | ✅ | ✅ | ✅ |
| `::cite[key]` | ✅ | ✅ | ✅ CSL-JSON | ✅ picker |
| `::bibliography` | ✅ | ✅ | ✅ | ✅ |
| `::video[src]` | ✅ | ✅ | ✅ | ✅ picker |
| `::audio[src]` | ✅ | ✅ | ✅ | ✅ picker |
| `::model[src]` (glTF/GLB) | ✅ | ✅ | ✅ | ✅ picker |
| `::embed[src]` (PDF) | ✅ | ✅ | ✅ | ✅ picker |
| `::data[src]` (CSV/JSON viz) | ✅ | ✅ | ✅ | ✅ picker |
| `::note`, `::details`, `::toc` | ✅ | ✅ | ✅ | — (manual) |
| `:::container{}` blocks | ✅ | ✅ | ✅ | — |

## Integrity hash algorithms (spec §9)

| Algorithm | TS | PY | RS | VW | CLI | ED |
|---|---|---|---|---|---|---|
| `sha256` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `sha512` | ✅ | — | ✅ | ✅ | ✅ | 🟡 |
| `blake3` | ✅ | — | ✅ | ✅ | ✅ | 🟡 |

The Python generators use SHA-256. The editor writes SHA-256 by default.
See the [known-answer vector](../spec/integrity-vectors.json) for the
precise checksum inputs.

## EPUB round-trip (Phase 2.4)

| Direction | CLI | Notes |
|---|---|---|
| MDZ → EPUB (`mdz export-epub`) | ✅ | yazl-based, EPUB OCF §4.3-correct (mimetype first + STORED), preserves `::fig`/`::eq`/`::tab` directive identity |
| EPUB → MDZ (`mdz import-epub`) | ✅ | turndown-based, symmetric with export side; refuses DRM-encrypted EPUBs (`META-INF/encryption.xml`) |
| Round-trip MDZ → EPUB → MDZ | ✅ | 15 vitest cases; preserves declared values + labeled-directive identity |

## Locale support (spec §8)

| Feature | TS | PY | VW | ED |
|---|---|---|---|---|
| `manifest.content.locales.available[]` enumeration | ✅ | ✅ | ✅ | ✅ |
| Multiple locale files (`document.<lang>.md`) | ✅ | ✅ | ✅ | ✅ |
| BCP-47 subtag fallback | — | — | ✅ | ✅ |
| Localized labeled-directive prefixes | — | — | ✅ 8 langs | ✅ |
| Side-by-side compare-locales UI | — | — | — | ✅ read-write |
| `Add locale` command | — | — | — | ✅ |
| Sync-scroll between locales | — | — | — | ✅ paragraph-aligned |

## Snapshots (`delta-snapshots-v1` extension, Phase 4.5)

| Operation | TS | PY | RS | VW | CLI | ED |
|---|---|---|---|---|---|---|
| Parse `index.json` | — | — | — | ✅ | ✅ | ✅ |
| Reconstruct version (chain walk + apply) | — | — | — | ✅ | ✅ | ✅ |
| `mdz snapshot create` | — | — | — | — | ✅ | — |
| `mdz snapshot view` | — | — | — | — | ✅ | — |
| `mdz snapshot list` | — | — | — | — | ✅ | — |
| `mdz snapshot export` | — | — | — | — | ✅ Phase 4.6.9 | — |
| Compare-versions diff UI | — | — | — | — | — | ✅ |
| Conformance fixtures | — | — | — | — | ✅ 5 fixtures | — |

## Accessibility (spec §14 + Phase 3.3)

| Capability | TS | PY | VW | CLI | ED |
|---|---|---|---|---|---|
| WCAG structural rules: image-alt / heading-order / link-name / document-language | — | ✅ runner | — | ✅ `cli/src/lib/a11y.ts` | ✅ live scan |
| Compliance-report sidecar JSON (`<archive>.a11y.json`) | — | — | — | ✅ `--a11y-report` Phase 3.3 | — |
| axe-core + Playwright runner (browser rules: contrast / labels / landmarks / button-name / link-name) | — | — | 🟡 7 fixtures | — | — |

CI runs the HTML controls and real viewer cases with Chromium and axe.
See [accessibility tests](../tests/accessibility/README.md) for coverage
and local instructions. These automated checks cover a subset of WCAG.

## Annotations (spec §6 + Phase 2.3b.4)

| Capability | TS | PY | VW | ED | CLI |
|---|---|---|---|---|---|
| Read `annotations/*.json` with W3C Web Annotation Data Model + 4 MDZ review motivations | ✅ | ✅ | ✅ render | ✅ sidebar | — |
| Reply-thread building (motivation=`replying`, target=parent id) | ✅ | ✅ | ✅ | ✅ | — |
| Trust warnings (unsigned editor decisions, unsigned author/reviewer comments) | ✅ | ✅ | 🟡 surface | ✅ | — |
| **Reply creation flow** (`createAnnotation` factory + `annotations:save` IPC + Reply button) | — | — | — | ✅ Phase 2.3b.4.3 | — |
| **Editorial decisions** (whole manuscript) | — | — | — | ✅ signed decisions | — |
| **Cryptographic signing of created annotations** (ed25519 + `security/signatures.json` patch) | — | — | — | ✅ decisions and optional signed replies | — |
| **`--role=public\|editor` launch flag** (filter confidential + in-progress editorial) | — | — | — | ✅ Phase 2.3b.4.3 | — |

## Editor-desktop integration tests (Phase 2.3a.7)

| Capability | ED |
|---|---|
| Built Electron window and sandboxed preload bridge | ✅ |
| Deterministic archive fixture and IPC open, save and reopen | ✅ |
| Directive insertion, form validation and cursor placement | ✅ 11 picker scenarios |
| Snapshot reconstruction and synchronized English/French scrolling | ✅ |
| Comments on selected source | ✅ W3C text quote, saved annotation and legacy conversion |
| Python cell execution and CDN failure handling | ✅ Local Pyodide 0.26.4 and simulated network failure |
| CI integration | ✅ Linux build and Electron tests under Xvfb |

See the [desktop test instructions](../editor-desktop/README.md#desktop-end-to-end-tests-on-linux)
for Linux and Xvfb. This coverage applies to the built editor on Linux.
Windows and macOS installer builds do not establish UI test coverage.

## Profiles (spec §13)

The CLI resolves the five built-in IDs offline. It checks required and
recommended fields, required and forbidden extensions and the presence
of required files. It warns when a profile has additional rules.

| Profile | Additional review |
|---|---|
| `mdz-core-v1` | Check the underlying archive and schema. |
| `mdz-advanced-v1` | Verify digests, chain links, signing policy and provenance. |
| `scientific-paper-v1` | Review sections, bibliography, identifiers, accessibility and signatures. |
| `api-reference-v1` | Check section structure, SemVer, endpoint tables and code languages. |
| `mathts-workbook-v1` | MathTS checks the ZIP envelope, YAML semantics, chart references and preview agreement. |

The CLI automatically checks the
[MathTS profile](../spec/profiles/mathts-workbook-v1.md) when declared.
It validates the closed manifest, member list and local order, size limits,
UTF-8 and SHA-256 digests. It refuses edits and new snapshots for these
distributions. Other tools need their own profile-specific safeguards.

The [paper template](../examples/scientific-paper/README.md) is unsigned.

## Cross-impl parity tests

| Direction | Harness | Status |
|---|---|---|
| TS ↔ Rust manifest | `tests/parity/rust_ts_manifest_parity.py` | ✅ Phase 4.6.2 |
| Python ↔ TS manifest | `tests/parity/py_ts_roundtrip.py` | ✅ Phase 1.3 |
| Python ↔ Rust manifest | — | ❌ Transitive via TS↔Rust + Py↔TS; direct harness deferred |

## How to update this matrix

1. Code change lands in a Phase X.Y or Phase 4.6.N entry.
2. Same PR updates the corresponding row in this file.
3. CI's `validate-roadmap` job catches `[x]` cited-path drift;
   the matrix isn't auto-checked but the underlying ROADMAP
   entries are. A future Phase 4.6.10 may introduce a YAML-
   driven generator that emits this matrix from a single
   source — for now, hand-maintenance is the contract.
