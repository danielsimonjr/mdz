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

The test suite exercises archive I/O, annotations, signing and renderer
helpers. `bun run test:e2e` additionally needs the native Electron executable,
Playwright and a display. The smoke and open/save scenarios are separate
from the unit suite. Some interactive scenarios are still skipped.

## Reading and reviewing

Open a document with **File → Open**. Saving an older archive prompts for
a new MDZ path. Keep the original if you need to verify old signatures.

The default public view filters private review material. Launch with
`--role=editor` to work on editorial decisions. This flag only selects a
view. Remove private annotations before distributing a public archive.

Save the manuscript before adding a reply or recording a decision. Replies
may be unsigned. Decisions require a local Ed25519 private key in PEM format.
The picker supplies it to the main process for one signature. The key is
never stored in the archive. Editing the manuscript or manifest changes the
signed revision. An embedded public key does not establish the signer's identity.
See the [signature profile](../spec/annotations.md) for the verification procedure.
