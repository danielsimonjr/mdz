# @mdz-format/viewer

Framework-agnostic `<mdz-viewer>` web component for rendering MDZ (Markdown
Zipped Container) archives in any browser.

**Status** 0.1.0-alpha. The reader supports MDZ v2.0 and v1.x archives.
It renders cell source and cached output without running code. Signature
counts identify unverified declarations in the metadata disclosure.

## Local setup

The package is private during the alpha. Install workspace dependencies
with `bun install --frozen-lockfile` at the repository root. Import
`@mdz-format/viewer` in a bundled workspace application or use the demo below.

Run `bun run build` in this package to emit TypeScript declarations and
both ES module builds. Use `node bundle.mjs` for the browser files alone.

- **Hosted component** — serve all of `dist/web/` together. Import
  `<script type="module" src="/web/viewer.js"></script>`. The component
  loads KaTeX when the expanded document contains inline or display math,
  including math in included files. HTTP range support loads separately
  when requested. The build checks the gzip size of all initial modules
  against 90 kB and all modules combined against 250 kB.
- **Standalone** — use `dist/viewer.js` for the extension or deployments
  requiring one offline file. This module includes the synchronous
  `renderMarkdown` API and its math renderer.

## Use

### Declarative

```html
<!-- Import the component in the application entry module first. -->

<mdz-viewer src="paper.mdz"></mdz-viewer>
<mdz-viewer
  src="paper.mdz"
  prefer-locales="ja-JP,en-US"
  variant="short"
  theme="auto">
</mdz-viewer>
```

### Programmatic

```js
import "@mdz-format/viewer";

const viewer = document.createElement("mdz-viewer");
document.body.appendChild(viewer);

// From a File input
fileInput.addEventListener("change", async (e) => {
  await viewer.setArchive(e.target.files[0]);
});

// Listen for load events
viewer.addEventListener("mdz-loaded", (e) => {
  console.log("Loaded:", e.detail.manifest.document.title);
});
viewer.addEventListener("mdz-error", (e) => {
  console.error(e.detail.userMessage);
});
```

## Attributes

| Attribute | Purpose |
|-----------|---------|
| `src` | URL of the MDZ archive to fetch and render |
| `prefer-locales` | Comma-separated BCP 47 tags for locale preference |
| `variant` | Preferred document variant ID for the default locale |
| `streaming` | Request HTTP ranges and defer loading media until visible |
| `show-manifest` | Open the document metadata panel on load |
| `theme` | `light` (default) / `dark` / `auto` (follows `prefers-color-scheme`) |

The reader tries `prefer-locales`, browser languages, the manifest's
fallback list and its default locale in order. It matches language tags
case-insensitively. A non-default locale keeps its translated entry point.
For the default locale the reader tries the requested variant, the
variant named `default`, then the first listed variant. Asset selection
uses available localized paths before responsive alternatives. The reader
evaluates media queries, format support and pixel density when loading.

Programmatic callers can use `loadArchive(source, { preferredLocales,
preferredVariant })`. The result exposes `activeLocale`, `activeVariant`
and the selected title. `getAssetURL(archive, path)` resolves selected
alternatives for the original path.

## Events

| Event | `detail` payload |
|-------|-----------------|
| `mdz-loaded` | `{ manifest, activeLocale, activeVariant }` — fires when the archive renders |
| `mdz-error` | `{ error, userMessage }` — fires on load/parse failure |

## Security

The viewer validates v2.0 manifests with the repository schema, checks
ZIP paths and size limits, and sanitizes the rendered HTML.

- `<script>`, `<iframe>`, `<object>`, `<embed>`, `<form>` — **stripped**
- `on*` event handler attributes — **stripped**
- `javascript:`, `vbscript:`, `file:`, `data:` URLs — **stripped**
- `<a target="_blank">` — automatically gets `rel="noopener noreferrer"`
- Archive-relative asset URLs — resolved to blob URLs (no external fetch)
- HTTPS links remain clickable. External media and includes are never fetched automatically.

Combined with the Phase 3 CSP profile (`docs/security/CSP.md`), this gives
the viewer a defense-in-depth posture against malicious archives.

## Accessibility

The viewer has an article landmark, keyboard skip control, focus indicators,
an accessible metadata disclosure and a status region. It displays content
warnings, feature declarations and unverified accessibility claims, flags
missing supporting resources, and offers descriptions and transcripts as
plain text. Caption tracks use archive files. See the
[automated report](../../tests/accessibility/README.md) for measured coverage.
Screen-reader testing and formal WCAG conformance review remain open.

## Size budget

The offline ES module includes KaTeX and the range reader, with no external
imports. The build measures gzip size and enforces 90 kB for the initial
browser modules and 250 kB for the complete split build.

## What's missing from 0.1.0

Future work includes the following features.

- Re-execute `::cell` blocks via Pyodide / webR (planned 0.3.0)
- Signature verification panel (Phase 3)
- Annotation layer for peer review (Phase 3)
- Syntax highlighting (planned 0.2.0)

## Development

```bash
cd packages/mdz-viewer
bun run dev       # Vite dev server with demo page
bun run build     # Compile the TypeScript modules
bun run test      # Vitest unit + sanitizer tests
bun run typecheck # tsc --noEmit
```

## License

MIT

## Local demo and streaming

Run `bun run dev` in this directory to try the local file picker and drop
zone. Tab to **Skip to document** or open **Document metadata** with Enter.
The `show-manifest` attribute expands metadata initially.

Use `<mdz-viewer streaming src="paper.mdz"></mdz-viewer>` for archives
served with HTTP byte ranges. Cross-origin hosts should expose
`Accept-Ranges` and `Content-Range` via CORS. The reader falls back to
a full download when ranges are unsupported. It defers non-Markdown files
in `assets/` and skips history in range mode. Images, video and audio
load as they enter the viewport. Whole and ranged loads verify declared
SHA-256, SHA-512 and BLAKE3 digests, including legacy asset checksums,
variant hashes, local include pins, v2 document content IDs and v2 manifest
checksums. A failed check during load emits `mdz-error`. Deferred
media failures emit `mdz-asset-unverified` and keep the media hidden.
These integrity checks do not authenticate the signer.

Programmatic callers using `loadArchive(url, { streaming: true })` should
await `archive.loadAsset?.(path)` before reading an asset from
`archive.entries`. Ordinary loads retain the complete entries map.
