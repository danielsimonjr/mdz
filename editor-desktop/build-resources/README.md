# Editor build resources

Generate the desktop icons from [the shared MDZ vector](../../tools/icons/mdz.svg)
with `node tools/icons/build.mjs` from the repository root. The script uses
the editor's optional Sharp dependency.

- `icon.png` is a 512 by 512 pixel application icon.
- `icon.ico`, `installer.ico`, `uninstaller.ico` and `installer-header.ico`
  contain six PNG sizes from 16 through 256 pixels for Windows.
- `entitlements.mac.plist` declares macOS permissions for JIT, networking
  and user-selected files.

## Adding signing certs

```bash
# macOS
export APPLE_ID="dev@example.com"
export APPLE_APP_SPECIFIC_PASSWORD="xxxx-xxxx-xxxx-xxxx"
export APPLE_TEAM_ID="ABCD123456"
export CSC_LINK="$(base64 -w0 < developer-cert.p12)"
export CSC_KEY_PASSWORD="cert-password"

# Windows EV cert (preferred — no SmartScreen warm-up period)
export CSC_LINK="$(base64 -w0 < windows-ev-cert.pfx)"
export CSC_KEY_PASSWORD="cert-password"

cd editor-desktop
npm run dist
```

In CI (`.github/workflows/release-editor.yml`) these come from GitHub Actions
secrets of the same name.
