import { test, expect, openSample } from "./fixtures/electron-app.js";

test.describe("directive picker modals", () => {
  test.beforeEach(async ({ app, page }) => {
    await openSample(app, page);
    // Insert at the beginning of the sample so assertions exercise the
    // CodeMirror selection, not a matching directive elsewhere in the file.
    const editor = page.locator("#source .cm-content");
    await editor.focus();
    await editor.press("ControlOrMeta+Home");
  });

  for (const kind of ["fig", "eq", "tab"] as const) {
    test(`::${kind} inserts a labeled block and focuses its body`, async ({ page }) => {
      await page.locator("#picker-fig").click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Kind").selectOption(kind);
      const id = dialog.getByLabel("ID", { exact: true });
      if (kind === "fig") {
        await id.fill("example");
        await id.press("Enter");
        await expect(dialog.locator(".directive-modal-error")).toContainText("already in use");
        await expect(id).toBeFocused();
      }
      await id.fill("experiment");
      await id.press("Enter");
      await expect(dialog).toBeHidden();
      await expect(page.locator("#source .cm-content")).toBeFocused();
      await page.keyboard.type("New caption");
      const lines = page.locator("#source .cm-line");
      await expect(lines.first()).toHaveText(`::${kind}{id=experiment}`);
      await expect(lines.nth(2)).toHaveText("New caption");
    });
  }

  test("::cell inserts the chosen settings and places the cursor inside the fence", async ({ page }) => {
    await page.locator("#picker-cell").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Language").selectOption("julia");
    await dialog.getByLabel("Kernel").fill("julia1");
    await dialog.getByLabel("Execution count").fill("3");
    await dialog.getByRole("button", { name: "Insert ::cell" }).click();
    await expect(dialog).toBeHidden();
    await page.keyboard.type("println(7)");
    const lines = page.locator("#source .cm-line");
    await expect(lines.first()).toHaveText("::cell{language=julia kernel=julia1 execution_count=3}");
    await expect(lines.nth(2)).toHaveText("```julia");
    await expect(lines.nth(3)).toHaveText("println(7)");
    await expect(lines.nth(4)).toHaveText("```");
  });

  test("::cite inserts multiple keys and a locator inline", async ({ page }) => {
    await page.locator("#picker-cite").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Citation keys").fill("smith2020, jones2019");
    await dialog.getByLabel("Suffix").fill("p. 42");
    await dialog.getByLabel("Suffix").press("Enter");
    await expect(dialog).toBeHidden();
    await expect(page.locator("#source .cm-line").first()).toHaveText(/^::cite\[smith2020,jones2019\]\{suffix="p\. 42"\}/);
  });

  test("::include requires an existing path and accepts a fragment", async ({ page }) => {
    await page.locator("#asset-file-input").setInputFiles({
      name: "methods.md", mimeType: "text/markdown", buffer: Buffer.from("# Protocol\n"),
    });
    const path = "assets/other/methods.md";
    await expect(page.locator("#asset-list")).toContainText(path);
    await page.locator("#picker-include").click();
    const dialog = page.getByRole("dialog");
    const target = dialog.getByLabel("Target path");
    await target.fill("absent.md");
    await target.press("Enter");
    await expect(dialog.locator(".directive-modal-error")).toContainText("not in the open archive");
    await target.fill(path);
    await dialog.getByLabel("Fragment").fill("protocol");
    await dialog.getByLabel("Fragment").press("Enter");
    await expect(dialog).toBeHidden();
    await expect(page.locator("#source .cm-line").first()).toHaveText(`::include[target=${path} fragment=protocol]`);
  });

  for (const [kind, file] of [
    ["video", "video/demo.mp4"],
    ["audio", "audio/clip.mp3"],
    ["model", "models/object.glb"],
    ["embed", "documents/paper.pdf"],
    ["data", "data/scores.csv"],
  ] as const) {
    test(`::${kind} inserts an asset from the open document`, async ({ page }) => {
      // The picker validates paths and extensions, without decoding media.
      const path = "assets/" + file;
      await page.locator("#asset-file-input").setInputFiles({
        name: file.split("/")[1], mimeType: "application/octet-stream", buffer: Buffer.from("sample"),
      });
      await expect(page.locator("#asset-list")).toContainText(path);
      await page.locator("#picker-" + kind).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Source path").fill(path);
      if (kind === "data") await dialog.getByLabel("Chart type").selectOption("bar");
      await dialog.getByLabel("Caption").fill("Trial results");
      await dialog.getByLabel("Caption").press("Enter");
      await expect(dialog).toBeHidden();
      const attrs = kind === "data" ? 'type=bar caption="Trial results"' : 'caption="Trial results"';
      await expect(page.locator("#source .cm-line").first()).toHaveText(`::${kind}[src=${path}]{${attrs}}`);
    });
  }
});
