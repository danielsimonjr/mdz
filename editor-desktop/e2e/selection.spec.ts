import { readFile, writeFile } from "node:fs/promises";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { test, expect, openSample } from "./fixtures/electron-app.js";

for (const legacy of [false, true]) {
  test(`comment on selected source text${legacy ? " after legacy manifest conversion" : ""}`, async ({ app, page }, info) => {
    const input = info.outputPath("sample.mdz");
    const output = legacy ? info.outputPath("converted.mdz") : input;
    const entries = unzipSync(await readFile(new URL("./fixtures/sample.mdz", import.meta.url)));
    if (legacy) {
      const { mdz_version, ...rest } = JSON.parse(strFromU8(entries["manifest.json"]));
      entries["manifest.json"] = strToU8(JSON.stringify({ ...rest, mdx_version: mdz_version }));
      await app.evaluate(({ dialog }, path) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
      }, output);
    }
    const original = zipSync(entries);
    await writeFile(input, original);
    await openSample(app, page, input);
    await page.getByRole("tab", { name: "Annotations" }).click();
    const comment = page.getByRole("button", { name: "Comment on selection" });
    await expect(comment).toBeDisabled();
    await page.locator("#source .cm-content").focus();
    await page.keyboard.press("ControlOrMeta+Home");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+ArrowRight");
    await comment.click();
    const dialog = page.getByRole("dialog", { name: "Comment on selection" });
    await expect(dialog.locator("blockquote")).toHaveText("E2E");
    await expect(dialog.getByLabel("Decision")).toBeHidden();
    const message = "Expand this acronym, please.";
    await dialog.getByLabel("Message").fill(message);
    await dialog.getByRole("button", { name: "Save comment" }).click();
    await expect(page.locator("#annotation-list .annotation-body")).toHaveText(message);
    await expect(page.locator("#annotation-list .annotation-quote")).toHaveText("E2E");
    if (legacy) expect(await readFile(input)).toEqual(Buffer.from(original));
    const saved = unzipSync(await readFile(output));
    expect(saved["document.md"]).toEqual(entries["document.md"]);
    const annotations = Object.keys(saved).filter(path => /^annotations\/.+\.json$/.test(path));
    expect(annotations).toHaveLength(1);
    expect(JSON.parse(strFromU8(saved[annotations[0]]))).toMatchObject({
      motivation: "commenting",
      target: { source: "document.md", selector: { type: "TextQuoteSelector", exact: "E2E", prefix: "# " } },
      body: { type: "TextualBody", format: "text/plain", value: message },
    });
  });
}
