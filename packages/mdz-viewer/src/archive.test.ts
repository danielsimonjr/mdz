import { expect, it, afterEach, vi } from "vitest";
import vectors from "../../../spec/integrity-vectors.json";
import { zipSync } from "fflate";
import { loadArchive } from "./archive.js";

const encode = (value: string) => new TextEncoder().encode(value);
const path = "assets/images/plot.png";
const document = {
  title: "Sample", id: "00000000-0000-4000-8000-000000000001",
  created: "2025-01-01T00:00:00Z", modified: "2025-01-02T00:00:00Z",
};
const manifest = { mdz_version: "2.0.0", document, content: { entry_point: "main.md" } };
function archive(fields: object = {}, files: Record<string, string> = {}) {
  return zipSync({
    "manifest.json": encode(JSON.stringify({ ...manifest, ...fields })),
    "main.md": encode("# Hello"),
    ...Object.fromEntries(Object.entries(files).map(([file, body]) => [file, encode(body)])),
  });
}
afterEach(() => vi.unstubAllGlobals());

it("validates complete v2 manifests and retains v1.x compatibility", async () => {
  await expect(loadArchive(archive({ document: { title: "Incomplete" } }))).rejects.toThrow("schema");
  await expect(loadArchive(archive({ mdz_version: "9.0.0" }))).rejects.toThrow("schema");
  await expect(loadArchive(archive({ mdz_version: "1.1.0" }))).resolves.toMatchObject({ content: "# Hello" });
  await expect(loadArchive(archive({ content: {
    entry_point: "main.md", variants: [{ id: "other", entry_point: "missing.md" }],
  } }))).rejects.toThrow("entry_point");
});

it("verifies the §9.6 vector against original manifest and entry point bytes", async () => {
  await loadArchive(archive(vectors.manifest, vectors.files));
  await expect(loadArchive(archive({ ...vectors.manifest, custom: {} }, vectors.files)))
    .rejects.toThrow("Manifest hash mismatch");
  await expect(loadArchive(archive(vectors.manifest, { ...vectors.files, "document.md": "# Modified" })))
    .rejects.toThrow("Document hash mismatch");
});

it("rejects ambiguous manifests with duplicate keys", async () => {
  const json = JSON.stringify(manifest).replace('"title":', '"title":"Ambiguous","title":');
  const bytes = zipSync({ "manifest.json": encode(json), "main.md": encode("Test") });
  await expect(loadArchive(bytes)).rejects.toThrow("Duplicate manifest key");
});

it.each(["./bad", "../bad", "/bad", "a//b", "a\\b", "a./b", "a /b", "a>b", "a".repeat(256)])(
  "rejects noncanonical ZIP paths even outside the manifest (%s)", async bad => {
    await expect(loadArchive(archive({}, { [bad]: "" }))).rejects.toThrow("Unsafe");
  },
);
it("accepts directory records but rejects duplicate files", async () => {
  await loadArchive(archive({}, { "assets/": "" }));
  const bytes = archive({}, { "ab": "1", "ac": "2" });
  for (let i = 0; i < bytes.length - 1; i++) {
    if (bytes[i] === 97 && bytes[i + 1] === 99) bytes[i + 1] = 98;
  }
  await expect(loadArchive(bytes)).rejects.toThrow("duplicate");
});

const multilingual = archive({
  content: {
    entry_point: "main.md",
    locales: { default: "en", fallback: ["de", "ja"], available: [
      { tag: "en", entry_point: "main.md" },
      { tag: "ja-JP", entry_point: "ja.md", title: "文書" },
      { tag: "de", entry_point: "de.md" },
    ] },
    variants: [{ id: "short", entry_point: "short.md" }, { id: "default", entry_point: "main.md" }],
  },
  assets: { images: [{ path, locales: [{ tag: "ja", path: "assets/ja.png", alt_text: "図" }] }] },
}, { "ja.md": "日本語", "de.md": "Deutsch", "short.md": "Short", "assets/ja.png": "ja", [path]: "plot" });

it("resolves user, browser and ordered fallback locales before document variants", async () => {
  vi.stubGlobal("navigator", { languages: ["en-US"] });
  const ja = await loadArchive(multilingual, { preferredLocales: ["JA-jp"], preferredVariant: "short" });
  expect(ja).toMatchObject({ content: "日本語", title: "文書", activeLocale: "ja-JP" });
  expect(ja.assets?.get(path)).toMatchObject({ path: "assets/ja.png", alt_text: "図" });
  expect((await loadArchive(multilingual)).content).toBe("# Hello");
  expect((await loadArchive(multilingual, { preferredVariant: "short" })).content).toBe("Short");
  vi.stubGlobal("navigator", { languages: ["fr"] });
  expect((await loadArchive(multilingual)).content).toBe("Deutsch");
});

it("checks both legacy checksums and variant hashes before publication", async () => {
  const invalid = "sha256:" + "0".repeat(64);
  for (const image of [
    { path, checksum: invalid },
    { path, variants: [{ path: "alt.png", content_hash: invalid }] },
  ]) {
    await expect(loadArchive(archive({ assets: { images: [image] } },
      { [path]: "plot", "alt.png": "alt" }))).rejects.toThrow("hash mismatch");
  }
});

it("resolves and verifies content-addressed files without filename extensions", async () => {
  const digest = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  const file = "assets/by-hash/sha256/" + digest;
  const loaded = await loadArchive(archive({
    assets: { images: [{ path: file, content_hash: "sha256:" + digest }] },
  }, { [file]: "abc" }));
  expect(loaded.entries.get(file)).toEqual(encode("abc"));
});

it("checks document identity, BLAKE3 hashes, size and variant membership", async () => {
  const hash = "blake3:6437b3ac38465133ffb63b75273a8db548c558465d79db03fd359c6cd5bd9d85";
  const image = { path, content_hash: hash };
  await loadArchive(archive({ assets: { images: [image] } }, { [path]: "abc" }));
  await expect(loadArchive(archive({ document: { ...document, content_id: hash } }))).rejects.toThrow("Document hash mismatch");
  await expect(loadArchive(archive({ assets: { images: [{ ...image, size_bytes: 1 }] } }, { [path]: "abc" })))
    .rejects.toThrow("size mismatch");
  await expect(loadArchive(archive({ assets: { images: [{ ...image, variants: [{ path: "missing.png" }] }] } }, { [path]: "abc" })))
    .rejects.toThrow("Missing asset");
});

it("prefers matching available variants and falls back to the original", async () => {
  const sample = archive({ assets: { images: [{ path, variants: [
    { path: "unsupported.png", formats: ["imaginary"] },
    { path: "dense.png", density: "2x" },
    { path: "small.png", media_conditions: "(max-width: 600px)" },
  ] }] } }, { [path]: "base", "dense.png": "dense", "small.png": "small", "unsupported.png": "x" });
  expect((await loadArchive(sample)).assets?.get(path)?.path).toBe(path);
  vi.stubGlobal("devicePixelRatio", 2);
  expect((await loadArchive(sample)).assets?.get(path)?.path).toBe("dense.png");
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  expect((await loadArchive(sample)).assets?.get(path)?.path).toBe("small.png");
});
