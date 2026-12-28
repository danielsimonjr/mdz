import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { unzipSync, zipSync } from "fflate";
import { test, expect, openSample } from "./fixtures/electron-app.js";

const require = createRequire(import.meta.url);
const cdn = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/**";

test.beforeEach(async ({ app, page }) => openSample(app, page));

test("MathTS previews cannot run Python even when a cell is not frozen", async ({ app, page }, info) => {
  const workbook = new URL("../../examples/v2/mathts-workbook.mdz", import.meta.url);
  const files = unzipSync(await readFile(workbook));
  const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]));
  files["document.md"] = Buffer.from('::cell{language="python"}\n```python\nprint(42)\n```\n');
  manifest.document.content_id = "sha256:" + createHash("sha256").update(files["document.md"]).digest("hex");
  files["manifest.json"] = Buffer.from(JSON.stringify(manifest));
  const file = info.outputPath("changed-preview.mdz");
  await writeFile(file, zipSync(files));
  const requests: string[] = [];
  await page.route(cdn, route => {
    requests.push(route.request().url());
    return route.abort();
  });
  const stale = await page.getByRole("button", { name: "Run cell 1" }).elementHandle();
  await openSample(app, page, file, manifest.document.title);
  await expect(page.locator("#preview .mdz-cell-lang-python")).toContainText("print(42)");
  await expect(page.locator(".mdz-run-button")).toHaveCount(0);
  const toolbar = page.locator("#run-cells-btn");
  await expect(toolbar).toBeDisabled();
  // Dispatch directly to test the handlers in addition to the disabled UI.
  await toolbar.dispatchEvent("click");
  await stale!.evaluate(button => button.dispatchEvent(new Event("click")));
  await expect(toolbar).toHaveText("Run Python cells");
  await expect(page.locator("#title")).toHaveText(manifest.document.title);
  await openSample(app, page);
  await expect(toolbar).toBeEnabled();
  await expect(page.getByRole("button", { name: "Run cell 1" })).toBeEnabled();
  expect(requests).toEqual([]);
});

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
