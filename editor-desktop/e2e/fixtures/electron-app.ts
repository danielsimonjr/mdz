/** Launch the built, sandboxed app in a fresh Playwright test directory. */

import { test as base, _electron, expect, type ElectronApplication, type Page } from "@playwright/test";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/** Resolve the built main-process entry. The build is a prerequisite. */
function resolveMainEntry(): string {
  const root = resolve(__dirname, "..", "..");
  return join(root, "dist", "main", "main.js");
}

type Fixtures = {
  app: ElectronApplication;
  page: Page;
};

export const test = base.extend<Fixtures>({
  app: async ({}, use, testInfo) => {
    const mainEntry = resolveMainEntry();
    if (!existsSync(mainEntry)) {
      throw new Error("Run bun run build inside editor-desktop before testing.");
    }
    const app = await _electron.launch({
      args: [mainEntry, `--user-data-dir=${testInfo.outputPath("electron")}`],
      // Spec workflows shouldn't trigger the auto-updater network call.
      env: { ...process.env, MDZ_EDITOR_E2E: "1" },
    });
    try {
      await use(app);
    } finally {
      await app.close();
    }
  },
  page: async ({ app }, use) => {
    const page = await app.firstWindow();
    // A failed preload can still leave the static HTML visible.
    await page.waitForSelector("body[data-mdz-ready='1']", { timeout: 10_000 });
    await use(page);
  },
});

export { expect };

/** Stub only the native chooser. The editor still opens and renders the actual archive. */
export async function openSample(
  app: ElectronApplication, page: Page, file = join(__dirname, "sample.mdz"), title = "E2E Sample Archive",
) {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, file);
  await page.locator("#open-btn").click();
  await expect(page.locator("#title")).toHaveText(title);
  await expect(page.locator("#picker-cell")).toBeEnabled();
}
