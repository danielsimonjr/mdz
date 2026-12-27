/** Exercise both the IPC boundary and the legacy Save As flow. */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promises as fsp } from "node:fs";
import { unzipSync, zipSync, strFromU8, strToU8 } from "fflate";
import { test, expect, openSample } from "./fixtures/electron-app.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

test.describe("open/save round-trip", () => {
  test("opens fixture archive and persists a manifest mutation", async ({ page }, info) => {
    const fixture = join(__dirname, "fixtures", "sample.mdz");

    // Step 1 — read fixture bytes via the contextBridge openFromPath.
    const opened = await page.evaluate(async (path) => {
      return await (window as unknown as {
        editorApi: { openFromPath: (p: string) => Promise<unknown> };
      }).editorApi.openFromPath(path);
    }, fixture);
    expect(opened).toMatchObject({
      ok: true,
      archive: { manifest: { document: { title: "E2E Sample Archive" } } },
    });

    // Step 2 — pick a fresh temp path and save with a mutated title.
    const outPath = info.outputPath("out.mdz");
    const saveResult = await page.evaluate(
      async ({ source, target }) => {
        const api = (window as unknown as {
          editorApi: {
            openFromPath: (p: string) => Promise<{
              ok: boolean;
              archive: { manifest: Record<string, unknown>; content: string };
            }>;
            saveToPath: (
              p: string,
              payload: { manifest: Record<string, unknown>; content: string },
            ) => Promise<{ ok: boolean }>;
          };
        }).editorApi;
        const original = await api.openFromPath(source);
        if (!original.ok) throw new Error("source did not open");
        const manifest = original.archive.manifest as Record<string, unknown>;
        const document = manifest.document as Record<string, unknown>;
        const mutated = {
          ...manifest,
          document: { ...document, title: "Mutated by e2e" },
        };
        return await api.saveToPath(target, {
          manifest: mutated,
          content: original.archive.content,
        });
      },
      { source: fixture, target: outPath },
    );
    expect(saveResult).toEqual({ ok: true });

    // Step 3 — reopen the saved archive and assert the mutation stuck.
    const reopened = await page.evaluate(async (path) => {
      return await (window as unknown as {
        editorApi: { openFromPath: (p: string) => Promise<unknown> };
      }).editorApi.openFromPath(path);
    }, outPath);
    expect(reopened).toMatchObject({
      ok: true,
      archive: { manifest: { document: { title: "Mutated by e2e" } } },
    });
  });
});

test("Save As converts an older archive to MDZ and preserves its original bytes", async ({ app, page }, info) => {
  const input = info.outputPath("earlier.mdx");
  const output = info.outputPath("converted.mdz");
  const entries = unzipSync(await fsp.readFile(join(__dirname, "fixtures", "sample.mdz")));
  const { mdz_version, ...manifest } = JSON.parse(strFromU8(entries["manifest.json"]));
  entries["manifest.json"] = strToU8(JSON.stringify({ ...manifest, mdx_version: mdz_version }));
  const original = zipSync(entries);
  await fsp.writeFile(input, original);
  await openSample(app, page, input);
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
  }, output);
  await page.locator(".cm-content").focus();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("New revision");
  await page.locator("#save-btn").click();
  await expect(page.locator("#path")).toHaveText(output);
  expect(await fsp.readFile(input)).toEqual(Buffer.from(original));
  const saved = unzipSync(await fsp.readFile(output));
  const converted = JSON.parse(strFromU8(saved["manifest.json"]));
  expect(converted.mdz_version).toBe(mdz_version);
  expect(converted).not.toHaveProperty("mdx_version");
  expect(strFromU8(saved["document.md"])).toContain("New revision");
  for (const path of ["document.fr.md", "assets/images/example.png", "history/snapshots/index.json"]) {
    expect(saved[path]).toEqual(entries[path]);
  }
});
