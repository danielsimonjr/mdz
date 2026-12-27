# MDZ desktop editor

The Electron alpha combines a CodeMirror source pane, live preview, asset
sidebar and notebook import. Use the comparison tools for snapshots and
translations. The preview extracts embedded MP4 and WebM data on demand,
keeping the original compressed archive in the main process. Saving
preserves deferred clips unless they were removed.

## Build and test

From the repository root with Bun installed, run the following commands.

```sh
bun install --frozen-lockfile
cd editor-desktop
bun run typecheck
bun run test
bun run build
```

The unit suite exercises archive I/O, annotations, signing and renderer
helpers.

### Desktop end-to-end tests on Linux

Keep the optional Electron and Playwright dependencies installed. The
tests launch the built app, so rerun `bun run build` after source changes.
From `editor-desktop/`, use a Linux desktop or install Xvfb, `xauth` and
the Electron runtime libraries for a headless run.

```sh
# Download the native executable if Bun skipped Electron's install script.
node ../node_modules/electron/install.js
xvfb-run -a bun run test:e2e
```

With a display already available, run `bun run test:e2e` directly.
Playwright uses the editor's own Electron executable. The suite checks
the preload bridge, archive open/save, directive insertion, version
comparison and synchronized locale scrolling. The Python cell scenarios
use local files from the pinned `pyodide@0.26.4` development dependency
for execution and simulate a failed CDN request separately.

## Reading and reviewing

Open a document with **File → Open**. Saving an older archive prompts for
a new MDZ path. The editor leaves the original file intact. Convert older
annotation keys with `mdz convert old.mdx -o copy.mdz`. Signed archives
and archives with manifest checksums require reissue by the authoring tool.

The editor opens in editorial mode. Launch with `--role=public` to filter
private review material. This flag only selects a
view. Remove private annotations before distributing a public archive.

Save the manuscript before annotating. Select text in the source pane and
choose **Comment on selection** in the Annotations tab to quote the passage.
Comments and replies may be unsigned. Decisions require a local Ed25519 private key in PEM format.
The picker supplies it to the main process for one signature. The key is
never stored in the archive. Editing the manuscript or manifest changes the
signed revision. An embedded public key does not establish the signer's identity.
See the [signature profile](../spec/annotations.md) for the verification procedure.
