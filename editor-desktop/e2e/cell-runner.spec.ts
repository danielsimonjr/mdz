import { createRequire } from "node:module";
import { test, expect, openSample } from "./fixtures/electron-app.js";

const require = createRequire(import.meta.url);
const cdn = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/**";

test.beforeEach(async ({ app, page }) => openSample(app, page));

test("running a Python cell writes its output to the document and preview", async ({ page }) => {
  // Exercise the actual pinned interpreter without a network dependency.
  await page.route(cdn, async route => {
    const file = new URL(route.request().url()).pathname.split("/").pop()!;
    if (!["pyodide.js", "pyodide.asm.js", "pyodide.asm.wasm", "pyodide-lock.json", "python_stdlib.zip"].includes(file)) {
      await route.abort();
      return;
    }
    await route.fulfill({
      path: require.resolve(`pyodide/${file}`),
      headers: { "access-control-allow-origin": "*" },
    });
  });
  await page.getByRole("button", { name: "Run cell 1" }).click();
  await expect(page.locator("#title")).toHaveText("Cell 1: ok", { timeout: 20_000 });
  await expect(page.locator(".cm-content")).toContainText("::output{type=stdout}");
  await expect(page.locator(".mdz-output-stdout")).toHaveText("hello from the fixture");
});

test("a failed Python download leaves the cell runnable and the source intact", async ({ page }) => {
  await page.route(cdn, route => route.abort());
  const before = await page.locator(".cm-content").textContent();
  const button = page.getByRole("button", { name: "Run cell 1" });
  await button.click();
  await expect(page.locator("#title")).toContainText("Cell 1 failed: failed to load Pyodide");
  await expect(button).toBeEnabled();
  expect(await page.locator(".cm-content").textContent()).toBe(before);
});
