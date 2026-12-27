/** Test the release ZIP in an isolated Chromium profile, with offline archive responses. */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import AdmZip from "adm-zip";
import { chromium } from "@playwright/test";

if (!process.argv[2]) throw Error("Pass the built extension ZIP path");
const temp = await mkdtemp(join(tmpdir(), "mdz-extension-"));
let browser;
try {
  const dir = join(temp, "extension");
  new AdmZip(process.argv[2]).extractAllTo(dir);
  browser = await chromium.launchPersistentContext(join(temp, "profile"), {
    channel: "chromium",
    ignoreDefaultArgs: ["--disable-extensions"],
    executablePath: process.env.CHROME_PATH,
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
  });
  browser.setDefaultTimeout(10_000);
  const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent("serviceworker");
  const id = new URL(worker.url()).host;
  const page = await browser.newPage();
  const sample = await readFile(new URL("../../editor-desktop/e2e/fixtures/sample.mdz", import.meta.url));
  const legacy = new AdmZip(sample);
  const { mdz_version, ...manifest } = JSON.parse(legacy.readAsText("manifest.json"));
  legacy.updateFile("manifest.json", Buffer.from(JSON.stringify({ ...manifest, mdx_version: mdz_version })));
  for (const [file, body] of [["sample.mdz", sample], ["legacy.mdx", legacy.toBuffer()]]) {
    const url = `https://archive.example/${file}`;
    await page.route(url, route => route.fulfill({ body, contentType: "application/zip" }));
    await page.goto(`chrome-extension://${id}/viewer/viewer.html?url=${encodeURIComponent(url)}`);
    const title = await page.locator("mdz-viewer .mdz-content h1").textContent();
    assert.equal(title, "E2E sample");
  }
  const rules = await worker.evaluate(async () => chrome.declarativeNetRequest.getDynamicRules());
  assert.ok(rules.some(rule => rule.id === 1), "Archive navigation rule was not installed");
  console.log("Installed the extension, checked navigation rules and rendered both archives.");
} finally {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
}
