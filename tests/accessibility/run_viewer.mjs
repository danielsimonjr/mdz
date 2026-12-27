// Run both tools against actual archives rendered by the registered web component.
import { build } from "esbuild";
import AdmZip from "adm-zip";
import pa11y from "pa11y";
import puppeteer from "puppeteer";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const read = path => readFileSync(path, "utf8");
const dir = join(import.meta.dirname, "fixtures");
const fixtures = JSON.parse(read(join(import.meta.dirname, "viewer-fixtures.json")));
for (const name of readdirSync(dir).sort()) {
  const manifest = join(dir, name, "manifest.json");
  fixtures.push({
    name,
    markdown: read(join(dir, name, "input.md")),
    manifest: existsSync(manifest) ? JSON.parse(read(manifest)) : undefined,
    rules: JSON.parse(read(join(dir, name, "expected.json"))).viewer_rules
  });
}
assert.ok(new Set(fixtures.map(f => f.name)).size >= 50);
const bundle = await build({
  entryPoints: [resolve(import.meta.dirname, "../../packages/mdz-viewer/src/index.ts")],
  bundle: true, write: false, format: "iife", loader: { ".css": "empty" },
});
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH });
const failures = [];
try {
  for (const {name, markdown, selector, manifest, rules = []} of fixtures) {
    const zip = new AdmZip({ noSort: true });
    zip.addFile("manifest.json", Buffer.from(JSON.stringify(manifest ?? {
      mdz_version: "2.0.0",
      document: {title: name, language: "en", id: "00000000-0000-4000-8000-000000000001",
        created: "2026-01-01T00:00:00Z", modified: "2026-01-01T00:00:00Z"},
      content: {entry_point: "document.md"}
    })));
    zip.addFile("document.md", Buffer.from(markdown));
    const page = await browser.newPage();
    try {
      await page.setOfflineMode(true);
      await page.setContent('<!doctype html><html lang="en"><title>Reader</title><main><mdz-viewer></mdz-viewer></main></html>');
      await page.addScriptTag({content: bundle.outputFiles[0].text});
      await page.evaluate(async (bytes, selector) => {
        const viewer = document.querySelector("mdz-viewer");
        let loaded = false;
        viewer.addEventListener("mdz-loaded", () => { loaded = true; });
        await viewer.setArchive(new Uint8Array(bytes));
        if (!loaded) throw Error("Archive failed to load");
        const content = viewer.shadowRoot.querySelector(".mdz-content");
        if (selector && !content.querySelector(selector)) throw Error("Missing " + selector);
      }, [...zip.toBuffer()], selector);
      if (name === "skip-link" || name === "keyboard-focus") {
        await page.keyboard.press("Tab");
        assert.ok(await page.evaluate(() => {
          const active = document.querySelector("mdz-viewer").shadowRoot.activeElement;
          return active.matches(".mdz-skip:focus-visible") && getComputedStyle(active).outlineStyle !== "none";
        }));
        await page.keyboard.press("Enter");
        assert.ok(await page.evaluate(() => document.querySelector("mdz-viewer").shadowRoot.activeElement.matches(".mdz-content")));
      }
      if (name === "reflow-text") {
        await page.setViewport({width: 320, height: 640});
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 320));
      }
      await page.addScriptTag({path: require.resolve("axe-core/axe.min.js")});
      const violations = await page.evaluate(async () => (await axe.run(document, {
        runOnly: {type:"tag", values:["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22a","wcag22aa","best-practice"]}
      })).violations.map(v => v.id).sort());
      const report = await pa11y("about:blank", {browser, page, ignoreUrl: true, runners:["axe"], standard:"WCAG2AA", includeWarnings:true, includeNotices:true});
      const codes = [...new Set(report.issues.filter(i => !i.runnerExtras?.needsFurtherReview).map(i => i.code))].sort();
      const expected = [...rules].sort();
      if ([violations, codes].some(actual => JSON.stringify(actual) !== JSON.stringify(expected))) {
        failures.push({name, expected, violations, codes});
      }
    } catch (error) {
      failures.push({name, error: error.message});
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
console.log(JSON.stringify(failures, null, 2));
console.log(fixtures.length - failures.length, "of", fixtures.length, "viewer fixtures matched");
if (failures.length) process.exitCode = 1;
