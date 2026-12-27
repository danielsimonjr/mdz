# Hosted MDZ reader

This Cloudflare Worker serves the reader page and ES modules for the browser.
The browser opens local files and fetches remote archives directly. The
Worker makes no outbound HTTP requests to archive or image URLs.

## Local development

From the repository root, install the workspace and build the browser module.

```sh
bun install --frozen-lockfile
(cd packages/mdz-viewer && bun run build)
cd packages/mdz-viewer-hosted
bun run typecheck
bun run test
bun run dev --local --ip 127.0.0.1 --port 8797
```

Open <http://127.0.0.1:8797/> and select or drop an archive. To share a public
archive, use `/?url=` followed by its percent-encoded HTTPS URL. The remote
host must permit cross-origin reads. The URL appears in the page metadata
and may be cached, so use public links without private credentials or tokens.
The same-origin iframe route is `/embed.html?url=…`.

Wrangler routes requests through the Worker first. The page loads `/web/viewer.js`
and requests math or range modules on demand. The self-contained bundle is
available at `/viewer.js`. Only these browser scripts reach the `ASSETS`
binding in `../mdz-viewer/dist`. Rebuild the sibling package after
changes to the viewer. The HTML loads the module with a matching CSP nonce.
The browser registers `<mdz-viewer>` and renders the document under Trusted
Types enforcement in supporting browsers.

To check the running Worker from another terminal, use the workspace
Playwright installation with Chromium. Set `CHROME_PATH` to use an existing
Chromium executable or install Chromium with Playwright first.

```sh
cd packages/mdz-viewer-hosted
bun run test:smoke
```

The smoke test opens the real example archive through the file picker, URL
and embed routes. It intercepts the test archive request locally, checks the
rendered heading and fails on browser errors.

## Social preview covers

Operators can configure public cover images in `wrangler.toml`. Bind each
archive's exact HTTPS URL, including any query string, to a trusted image.

```toml
[vars.COVER_IMAGES]
"https://papers.example.org/report.mdz" = "https://cdn.example.org/report.png"
```

The Worker emits Open Graph and Twitter image metadata only for exact matches.
An unlisted archive has a text preview. Query parameters cannot supply covers.
Social networks may fetch the configured image when building previews.
