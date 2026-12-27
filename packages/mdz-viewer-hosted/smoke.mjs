// Exercise the actual Worker response and browser bundle against a local
// archive, including Trusted Types and the page's script nonce.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";

const origin = "http://127.0.0.1:8797";
const archive = "https://papers.example.test/example.mdz";
const example = new URL("../../examples/example-document.mdz", import.meta.url);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
try {
  const page = await browser.newPage();
  const failures = [];
  page.on("pageerror", error => failures.push(error.message));
  page.on("console", message => {
    if (message.type() === "error") failures.push(message.text());
  });
  await page.route("**/*", async route => {
    const url = route.request().url();
    if (url === archive) {
      return route.fulfill({
        body: await readFile(example),
        contentType: "application/vnd.mdz-container+zip",
        headers: { "Access-Control-Allow-Origin": origin },
      });
    }
    if (new URL(url).origin === origin) return route.continue();
    return route.abort();
  });
  for (const path of ["/", "/?url=" + encodeURIComponent(archive), "/embed.html?url=" + encodeURIComponent(archive)]) {
    const response = await page.goto(origin + path);
    assert.match(response.headers()["content-security-policy"], /require-trusted-types-for 'script'/);
    if (path === "/") await page.locator("#archive").setInputFiles({
      name: "example.mdz", mimeType: "application/vnd.mdz-container+zip", buffer: await readFile(example),
    });
    try {
      await page.locator("mdz-viewer .mdz-content").getByText("MDZ Format Demonstration Document", {exact:true})
        .waitFor({timeout: 8000});
    } catch (error) {
      console.error(failures, await page.locator("mdz-viewer").innerText());
      throw error;
    }
    assert.deepEqual(failures, []);
    console.log("Rendered", path);
  }
} finally {
  await browser.close();
}
