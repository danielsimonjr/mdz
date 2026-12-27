# Reproducing the MDZ Viewer browser extension

From the repository root of a clean checkout, use Node.js 20.19 or later
and the Bun version pinned by the root package.json. Use the same tool
versions as the release build when comparing hashes.

```bash
bun install --frozen-lockfile
node --test browser-extension/test/*.test.js
node browser-extension/build.js --print-sha256
```

The output is `mdz-viewer-extension-<version>.zip` in the repository root.
The version comes from `browser-extension/manifest.json`. Compare the
printed SHA-256 with the unsigned release ZIP before store signing.

Each invocation of `browser-extension/build.js` runs
`node packages/mdz-viewer/bundle.mjs`. The standalone ESM output from
`packages/mdz-viewer/dist/viewer.js` enters the ZIP as
`vendor/mdz-viewer.js`. The package also contains the manifest and files
from `background/`, `content/`, `popup/`, `viewer/` and `icons/`. The
bundler excludes tests and host metadata, sorts paths and pins ZIP
timestamps to the ZIP epoch.

CI runs the manifest and packaging tests and compares two independent
builds. For AMO review, provide the matching source revision including
the workspace dependency lockfile and both build scripts.
