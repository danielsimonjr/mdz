# MDZ Viewer — Browser Extension

Universal WebExtensions-compatible browser extension that renders MDZ archives inline. Works in Chrome, Edge, Firefox, Brave, and Arc
from a single build — targets Manifest V3.

The extension ZIP contains the standalone viewer module. It renders archives
locally without downloading executable code.

## Architecture

```
browser-extension/
├── manifest.json              MV3 manifest — 4-store-compatible
├── background/
│   └── service-worker.js      DNR rule registration; message bus
├── content/
│   └── archive-detector.js    Enhance .mdz links on arbitrary pages
├── popup/
│   ├── popup.html             Toolbar popup: URL input + drop zone
│   └── popup.js
├── viewer/
│   ├── viewer.html            Full-tab archive renderer
│   ├── viewer.js              Loads the bundled web component
│   └── viewer.css
├── icons/                     16 / 48 / 128 PNG app icons
└── vendor/
    └── mdz-viewer.js          Generated in the ZIP from packages/mdz-viewer
```

## Development

From the repository root, install the workspace dependencies and build the extension.

```bash
bun install --frozen-lockfile
node browser-extension/build.js --output /tmp/mdz-extension.zip
unzip /tmp/mdz-extension.zip -d /tmp/mdz-extension
```

In Chrome or Edge, enable Developer mode on the extensions page, choose
**Load unpacked**, and select the extracted directory. In Firefox, open
`about:debugging`, choose **This Firefox** and **Load Temporary Add-on**,
then select the extracted `manifest.json`. The source directory lacks the
generated `vendor/mdz-viewer.js`. Rebuild and extract after changing sources.

Use Playwright's test Chromium to check the packaged viewer in a fresh profile.

```sh
node_modules/.bin/playwright install --no-shell chromium
node tests/extension/smoke.mjs /tmp/mdz-extension.zip
```

Run `node --test browser-extension/test/*.test.js` to check the manifest,
package contents, component registration and reproducibility.

## Publishing (when ready)

- **Chrome Web Store:** requires $5 developer registration; signed ZIP upload
- **Firefox Add-ons (AMO):** free; requires reproducible build (see
  `browser_specific_settings.gecko.id`) and source-code submission
- **Edge Add-ons:** free; same package as Chrome
- **Brave:** uses the Chrome Web Store package directly — no separate submission
- **Arc:** uses the Chrome Web Store package directly

## Security

- Manifest V3 service worker — no persistent background page
- Declarative Net Request rules replace deprecated webRequest blocking
- CSP on extension pages: `default-src 'self'`
- Content script runs at `document_end` and only listens; no network access
- No remote code loading — viewer is bundled locally

## Permissions justification

| Permission | Why |
|------------|-----|
| `declarativeNetRequest` | Path-based (`.mdz`) and MIME-based rules that redirect archive URLs to the built-in viewer page |
| `declarativeNetRequestWithHostAccess` | Required because the DNR rule applies to arbitrary origins (any page that serves `.mdz`) |
| `<all_urls>` host permission | Content script enhances `<a href="*.mdz">` links on any page with an "Open" button; `chrome.tabs.create` from the popup also uses it. (We deliberately do NOT request `activeTab` or `storage` — neither is used by the 0.1 build.) |
