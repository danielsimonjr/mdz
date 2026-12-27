# @mdz-format/viewer

Framework-agnostic `<mdz-viewer>` web component for rendering MDZ (Markdown
Zipped Container) archives in any browser.

**Status:** 0.1.0-alpha. Core rendering works; signature verification, cell
re-execution, and accessibility conformance are landing in Phase 3.

## Local setup

The package is private during the alpha. Install workspace dependencies
with `bun install --frozen-lockfile` at the repository root. Import
`@mdz-format/viewer` in a bundled workspace application or use the demo below.

Run `bun run build` in this package to emit TypeScript declarations and a
standalone `dist/viewer.js` ES module. The hosted reader and extension use
that file directly. Import it with `<script type="module" src="/viewer.js"></script>`
when serving the viewer without an application bundler.

## Use

### Declarative

```html
<!-- Import the component in the application entry module first. -->

<mdz-viewer src="paper.mdz"></mdz-viewer>
<mdz-viewer
  src="paper.mdz"
  prefer-locales="ja-JP,en-US"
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
| `theme` | `light` (default) / `dark` / `auto` (follows `prefers-color-scheme`) |

## Events

| Event | `detail` payload |
|-------|-----------------|
| `mdz-loaded` | `{ manifest }` — fires when the archive renders |
| `mdz-error` | `{ error, userMessage }` — fires on load/parse failure |

## Security

The viewer runs archive content with a strict allowlist sanitizer:

- `<script>`, `<iframe>`, `<object>`, `<embed>`, `<form>` — **stripped**
- `on*` event handler attributes — **stripped**
- `javascript:`, `vbscript:`, `file:`, `data:` URLs — **stripped**
- `<a target="_blank">` — automatically gets `rel="noopener noreferrer"`
- Archive-relative asset URLs — resolved to blob URLs (no external fetch)
- Absolute `https://` URLs — passed through

Combined with the Phase 3 CSP profile (`docs/security/CSP.md`), this gives
the viewer a defense-in-depth posture against malicious archives.

## Accessibility

The viewer has an article landmark, keyboard skip control, focus indicators,
an accessible metadata disclosure and a status region. See the
[automated report](../../tests/accessibility/README.md) for measured coverage.
Screen-reader testing and formal WCAG conformance review remain open.

## Size budget

| Module | Gzipped |
|--------|---------|
| Core shell (archive + render + sanitizer) | target ≤80KB |
| Math (KaTeX, lazy-loaded on first `$...$`) | ~75KB |
| Syntax highlighting (lazy-loaded) | ~30KB |
| Total with math + highlight + archive | target ≤250KB |

Core shell stays lean so text-only scientific papers render instantly.

## What's missing from 0.1.0

The alpha scope ships rendering + sanitization + locale resolution. Not yet:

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
load as they enter the viewport. A declared SHA-256 or SHA-512 mismatch prevents
display and emits `mdz-asset-unverified`. This checks content against the
manifest and does not authenticate the manifest itself.

Programmatic callers using `loadArchive(url, { streaming: true })` should
await `archive.loadAsset?.(path)` before reading an asset from
`archive.entries`. Ordinary loads retain the complete entries map.
