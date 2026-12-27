import { test, expect, openSample } from "./fixtures/electron-app.js";

test.describe("compare modals", () => {
  test.beforeEach(async ({ app, page }) => openSample(app, page));

  test("compares the live draft against the base and reconstructed snapshots", async ({ page }) => {
    const editor = page.locator(".cm-content");
    await editor.focus();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.insertText("## Draft addition");

    await page.getByRole("button", { name: "Compare versions" }).click();
    const modal = page.locator("dialog.diff-modal");
    const version = modal.getByLabel("Snapshot version");
    await expect(version).toHaveValue("1");
    await expect(modal.locator(".block-added")).toContainText("Draft addition");
    await expect(modal.locator(".block-removed")).toHaveCount(0);

    await version.selectOption("2");
    await expect(modal.locator(".block-removed")).toContainText("Updated for snapshot v2.");
    await expect(modal.locator(".block-added")).toContainText("Draft addition");
    await version.selectOption("1");
    await expect(modal.locator(".block-removed")).toHaveCount(0);
    await modal.getByRole("button", { name: "Close" }).click();
    await expect(modal).toHaveCount(0);
  });

  test("aligns the English and French paragraphs when scrolling both ways", async ({ page }) => {
    await page.setViewportSize({ width: 850, height: 250 });
    await page.locator("#locale-btn").click();
    const modal = page.locator("dialog.locale-modal");
    const left = modal.locator(".left-pane");
    const right = modal.getByLabel("Sibling locale source");
    await expect(modal.getByLabel("Sibling locale", { exact: true })).toHaveValue("fr");
    await expect(left).toContainText("E2E sample");
    await expect(right).toHaveValue(/Échantillon e2e/);

    // The figure starts at source line 8 in English and 5 in French.
    await left.evaluate(el => { el.scrollTop = 7 * parseFloat(getComputedStyle(el).lineHeight); });
    await expect.poll(() => right.evaluate(el =>
      Math.round(el.scrollTop / parseFloat(getComputedStyle(el).lineHeight)))).toBe(4);
    await right.evaluate(el => { el.scrollTop = 0; });
    await expect.poll(() => left.evaluate(el => el.scrollTop)).toBe(0);
    await modal.getByRole("button", { name: "Close" }).click();
    await expect(modal).toHaveCount(0);
  });
});
