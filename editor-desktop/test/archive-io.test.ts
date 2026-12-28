/**
 * Unit tests for the editor's pure archive-I/O layer.
 *
 * The Electron host is unmocked here on purpose — `archive-io.ts`
 * accepts an injected `FsLike` adapter so production wires
 * `node:fs/promises` while tests wire `MemoryFs`. The IPC handlers
 * in `main.ts` are intentionally thin; their integration with the
 * BrowserWindow / dialog API is verified by Playwright in
 * Phase 2.3a.6 (release-engineering pass), not here.
 */

import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { zipSync, unzipSync } from "fflate";
import {
  isWorkbookProfile,
  openArchive,
  saveArchive,
  ArchiveOpenError,
  ArchiveSaveError,
  MemoryFs,
} from "../src/main/archive-io.js";

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8");

const MINIMAL_MANIFEST = {
  mdz_version: "2.0.0",
  document: {
    id: "00000000-0000-0000-0000-000000000123",
    title: "Editor Shell Smoke",
    created: "2026-01-01T00:00:00Z",
    modified: "2026-01-01T00:00:00Z",
  },
  content: { entry_point: "document.md" },
};

function buildMdz(extra: Record<string, Uint8Array> = {}): Uint8Array {
  return zipSync({
    "manifest.json": enc.encode(JSON.stringify(MINIMAL_MANIFEST)),
    "document.md": enc.encode("# Hello\n\nFrom test.\n"),
    ...extra,
  });
}

describe("openArchive", () => {
  it("reads a valid MDZ and returns parsed manifest + content", async () => {
    const fs = new MemoryFs();
    fs.seed("/tmp/x.mdz", buildMdz());
    const archive = await openArchive("/tmp/x.mdz", fs);
    expect(isWorkbookProfile(archive.manifest)).toBe(false);
    expect(archive.path).toBe("/tmp/x.mdz");
    expect((archive.manifest.document as { title: string }).title).toBe(
      "Editor Shell Smoke",
    );
    expect(archive.content).toContain("Hello");
    expect(archive.entries.has("manifest.json")).toBe(true);
    expect(archive.entries.has("document.md")).toBe(true);
  });

  it("throws ArchiveOpenError when the file does not exist", async () => {
    const fs = new MemoryFs();
    await expect(openArchive("/tmp/missing.mdz", fs)).rejects.toBeInstanceOf(
      ArchiveOpenError,
    );
  });

  it("throws ArchiveOpenError on non-ZIP bytes", async () => {
    const fs = new MemoryFs();
    fs.seed("/tmp/garbage.mdz", enc.encode("not a zip"));
    await expect(openArchive("/tmp/garbage.mdz", fs)).rejects.toThrow(
      /not a valid ZIP/i,
    );
  });

  it("throws ArchiveOpenError when manifest.json is missing", async () => {
    const fs = new MemoryFs();
    fs.seed(
      "/tmp/no-manifest.mdz",
      zipSync({ "document.md": enc.encode("body") }),
    );
    await expect(openArchive("/tmp/no-manifest.mdz", fs)).rejects.toThrow(
      /missing manifest/i,
    );
  });

  it("throws ArchiveOpenError when manifest.json is invalid JSON", async () => {
    const fs = new MemoryFs();
    fs.seed(
      "/tmp/bad-manifest.mdz",
      zipSync({
        "manifest.json": enc.encode("{ not valid"),
        "document.md": enc.encode("body"),
      }),
    );
    await expect(openArchive("/tmp/bad-manifest.mdz", fs)).rejects.toThrow(
      /not valid JSON/i,
    );
  });

  it("throws ArchiveOpenError when entry_point file is missing", async () => {
    const fs = new MemoryFs();
    fs.seed(
      "/tmp/no-entry.mdz",
      zipSync({ "manifest.json": enc.encode(JSON.stringify(MINIMAL_MANIFEST)) }),
    );
    await expect(openArchive("/tmp/no-entry.mdz", fs)).rejects.toThrow(
      /missing entry_point/i,
    );
  });

  it("honors a custom entry_point declared in the manifest", async () => {
    const fs = new MemoryFs();
    const customManifest = {
      ...MINIMAL_MANIFEST,
      content: { entry_point: "chapters/01.md" },
    };
    fs.seed(
      "/tmp/custom-ep.mdz",
      zipSync({
        "manifest.json": enc.encode(JSON.stringify(customManifest)),
        "chapters/01.md": enc.encode("Custom entry-point body."),
      }),
    );
    const archive = await openArchive("/tmp/custom-ep.mdz", fs);
    expect(archive.content).toBe("Custom entry-point body.");
  });
});

describe("saveArchive", () => {
  it("opens the MathTS preview but refuses edits, profile stripping and overwrites", async () => {
    const fs = new MemoryFs();
    const bytes = readFileSync(new URL("../../examples/v2/mathts-workbook.mdz", import.meta.url));
    fs.seed("study.mdz", bytes);
    const opened = await openArchive("study.mdz", fs);
    expect(isWorkbookProfile(opened.manifest)).toBe(true);
    expect(opened.content).toContain("# MathTS workbook");
    const edited = { manifest: opened.manifest, content: "Edited preview" };
    const stripped = { ...edited, manifest: MINIMAL_MANIFEST };
    const readOnly = /MathTS workbook distributions are read-only/;
    await expect(saveArchive("study.mdz", edited, fs, opened)).rejects.toThrow(readOnly);
    await expect(saveArchive("study.mdz", stripped, fs)).rejects.toThrow(readOnly);
    await expect(saveArchive("copy.mdz", stripped, fs, opened)).rejects.toThrow(readOnly);
    await expect(saveArchive("copy.mdz", edited, fs)).rejects.toThrow(readOnly);
    expect(fs.peek("study.mdz")).toBe(bytes);
    expect(fs.peek("copy.mdz")).toBeUndefined();
  });

  it("writes a manifest-first ZIP with content + assets", async () => {
    const fs = new MemoryFs();
    const assets = new Map<string, Uint8Array>([
      ["assets/images/fig.png", new Uint8Array([1, 2, 3])],
    ]);
    await saveArchive(
      "/tmp/out.mdz",
      {
        manifest: MINIMAL_MANIFEST as unknown as Record<string, unknown>,
        content: "# Saved\n",
        assets,
      },
      fs,
    );
    const written = fs.peek("/tmp/out.mdz")!;
    expect(written.byteLength).toBeGreaterThan(0);
    const inflated = unzipSync(written);
    expect(Object.keys(inflated)).toContain("manifest.json");
    expect(Object.keys(inflated)).toContain("document.md");
    expect(Object.keys(inflated)).toContain("assets/images/fig.png");
    expect(dec.decode(inflated["document.md"])).toBe("# Saved\n");
  });

  it("rejects asset paths that collide with the canonical manifest entry", async () => {
    const fs = new MemoryFs();
    const assets = new Map([["manifest.json", enc.encode("hijack")]]);
    await expect(
      saveArchive(
        "/tmp/collision.mdz",
        {
          manifest: MINIMAL_MANIFEST as unknown as Record<string, unknown>,
          content: "body",
          assets,
        },
        fs,
      ),
    ).rejects.toBeInstanceOf(ArchiveSaveError);
  });

  it("round-trips: save then open returns the same manifest title", async () => {
    const fs = new MemoryFs();
    await saveArchive(
      "/tmp/rt.mdz",
      {
        manifest: MINIMAL_MANIFEST as unknown as Record<string, unknown>,
        content: "# Round Trip\n",
      },
      fs,
    );
    const reopened = await openArchive("/tmp/rt.mdz", fs);
    expect(
      (reopened.manifest.document as { title: string }).title,
    ).toBe("Editor Shell Smoke");
    expect(reopened.content).toBe("# Round Trip\n");
  });

  it("manifest.json is the FIRST entry in the saved ZIP (spec §10.2)", async () => {
    const fs = new MemoryFs();
    await saveArchive(
      "/tmp/order.mdz",
      {
        manifest: MINIMAL_MANIFEST as unknown as Record<string, unknown>,
        content: "body",
        assets: new Map([
          ["assets/data/big.csv", new Uint8Array(100)],
          ["assets/images/a.png", new Uint8Array(10)],
        ]),
      },
      fs,
    );
    const written = fs.peek("/tmp/order.mdz")!;
    const inflated = unzipSync(written);
    // fflate's unzipSync returns an object whose key order matches the
    // ZIP's local-header order. manifest.json must be first.
    expect(Object.keys(inflated)[0]).toBe("manifest.json");
  });
});

describe("deferred video extraction", () => {
  it("uses the original ZIP on demand and saves untouched clips, excluding removals", async () => {
    const { DeferredVideos } = await import("../src/main/archive-io.js");
    const { AssetStore } = await import("../src/renderer/asset-store.js");
    const fs = new MemoryFs();
    const first = "assets/video/first.mp4";
    const other = "assets/video/other.webm";
    const removed = "assets/video/removed.mp4";
    const original = buildMdz({
      [first]: enc.encode("first"),
      [other]: enc.encode("other"),
      [removed]: enc.encode("removed"),
    });
    fs.seed("doc.mdz", original);
    const videos = new DeferredVideos();
    const archive = await openArchive("doc.mdz", fs, videos);
    expect(archive.entries.has(first)).toBe(false);
    expect(videos.sizes.get(first)).toBe(5);
    expect(() => videos.read("manifest.json")).toThrow("Unknown video");
    fs.seed("doc.mdz", buildMdz());
    const loaded: string[] = [];
    const assets = new AssetStore();
    await assets.loadFromArchive(archive.entries, videos.sizes, async path => {
      loaded.push(path);
      return videos.read(path);
    });
    expect(loaded).toEqual([]);
    expect(() => assets.toEntriesMap()).toThrow("unloaded");
    expect((await assets.materialize(first))?.bytes).toEqual(enc.encode("first"));
    expect(loaded).toEqual([first]);
    assets.remove(removed);
    await assets.prepareSave();
    expect(loaded).toEqual([first, other]);
    await saveArchive("doc.mdz", {
      content: archive.content, manifest: archive.manifest, assets: assets.toEntriesMap(),
    }, fs);
    const saved = await openArchive("doc.mdz", fs);
    expect(saved.entries.get(first)).toEqual(enc.encode("first"));
    expect(saved.entries.get(other)).toEqual(enc.encode("other"));
    expect(saved.entries.has(removed)).toBe(false);
  });
});

describe("legacy desktop save boundaries", () => {
  const payload = { manifest: MINIMAL_MANIFEST, content: "# Revised" };
  const legacy = { mdx_version: "1.1.0", document: MINIMAL_MANIFEST.document };

  it("rejects a legacy path or an existing legacy manifest even with a normalized payload", async () => {
    const fs = new MemoryFs();
    const original = buildMdz({ "manifest.json": enc.encode(JSON.stringify(legacy)) });
    fs.seed("legacy.mdz", original);
    await expect(saveArchive("old.MDX", payload, fs)).rejects.toThrow("read-only");
    await expect(saveArchive("legacy.mdz", payload, fs)).rejects.toThrow("read-only");
    expect(fs.peek("old.MDX")).toBeUndefined();
    expect(fs.peek("legacy.mdz")).toEqual(original);
  });

  it("allows a fresh canonical copy without overwriting another file", async () => {
    const fs = new MemoryFs();
    const original = buildMdz({ "manifest.json": enc.encode(JSON.stringify(legacy)) });
    fs.seed("legacy.mdz", original);
    const previous = await openArchive("legacy.mdz", fs);
    await saveArchive("fresh.mdz", { ...payload, manifest: previous.manifest }, fs, previous);
    const copy = await openArchive("fresh.mdz", fs);
    expect(copy.manifest.mdz_version).toBe("1.1.0");
    expect(copy.manifest).not.toHaveProperty("mdx_version");
    await expect(saveArchive("fresh.mdz", payload, fs, previous)).rejects.toThrow("new .mdz");
    expect((await openArchive("fresh.mdz", fs)).manifest).toEqual(copy.manifest);
    expect(fs.peek("legacy.mdz")).toEqual(original);
  });

  it.each([
    { signature: { value: "signed" } },
    { signatures: [{ value: "signed" }] },
    { integrity: { manifest_checksum: "sha256:abc" } },
  ])("checks original protection before a normalized Save As (%j)", async security => {
    const fs = new MemoryFs();
    fs.seed("old.mdz", buildMdz({
      "manifest.json": enc.encode(JSON.stringify({ ...legacy, security })),
    }));
    const previous = await openArchive("old.mdz", fs);
    await expect(saveArchive("new.mdz", payload, fs, previous)).rejects.toThrow("signature or manifest checksum");
    expect(fs.peek("new.mdz")).toBeUndefined();
  });

  it("detects detached signatures on a legacy path even with a canonical version key", async () => {
    const fs = new MemoryFs();
    fs.seed("old.mdx", buildMdz({ "security/signatures.json": enc.encode('{"signatures":[]}') }));
    const previous = await openArchive("old.mdx", fs);
    await expect(saveArchive("new.mdz", payload, fs, previous)).rejects.toThrow("signature");
    expect(fs.peek("new.mdz")).toBeUndefined();
  });

  it.each(["mdx:status", "mdx:replies"])("directs %s annotation migration to the CLI", async key => {
    const fs = new MemoryFs();
    fs.seed("old.mdx", buildMdz({
      "annotations/annotations.json": enc.encode(JSON.stringify({ annotations: [{ [key]: [] }] })),
    }));
    const previous = await openArchive("old.mdx", fs);
    await expect(saveArchive("new.mdz", payload, fs, previous)).rejects.toThrow("mdz convert");
    expect(fs.peek("new.mdz")).toBeUndefined();
  });

  it("does not rewrite opaque annotation text containing legacy terminology", async () => {
    const fs = new MemoryFs();
    const raw = enc.encode('{"annotations":[{"body":"mdx:status", "mdz:status":"open"}]}');
    const name = "annotations/annotations.json";
    fs.seed("old.mdx", buildMdz({ [name]: raw }));
    const previous = await openArchive("old.mdx", fs);
    await saveArchive("new.mdz", { ...payload, assets: new Map([[name, raw]]) }, fs, previous);
    expect((await openArchive("new.mdz", fs)).entries.get(name)).toEqual(raw);
  });
});

describe("v2 archive conformance", () => {
  const manifest = {
    ...MINIMAL_MANIFEST,
    content: {
      entry_point: "chapters/start.md",
      locales: {
        default: "en",
        available: [{ tag: "en", entry_point: "chapters/start.md" }, { tag: "de", entry_point: "de/main.md" }],
      },
      variants: [{ id: "short", entry_point: "short.md" }],
      additional_files: [{ path: "extra.md" }],
    },
  };

  it("preserves supplementary files and restores streaming order on save", async () => {
    const fs = new MemoryFs();
    fs.seed("input.mdz", zipSync({
      "assets/images/a.png": enc.encode("image"),
      "assets/images/b.png": enc.encode("b"),
      "assets/data/t.csv": enc.encode("a,b,c,d"),
      "annotations/annotations.json": enc.encode('{"annotations":[]}'),
      "styles/print.css": enc.encode("p {}"),
      "styles/base.css": enc.encode("b {}"),
      "short.md": enc.encode("Short"),
      "chapters/start.md": enc.encode("Main"),
      "de/main.md": enc.encode("Start"),
      "extra.md": enc.encode("Bonus"),
      "manifest.json": enc.encode(JSON.stringify(manifest)),
    }));
    const previous = await openArchive("input.mdz", fs);
    await saveArchive("output.mdz", { manifest, content: "Updated" }, fs, previous);
    const saved = await openArchive("output.mdz", fs);
    expect(saved.content).toBe("Updated");
    expect([...saved.entries.keys()]).toEqual([
      "manifest.json", "chapters/start.md", "de/main.md", "short.md",
      "styles/base.css", "styles/print.css", "annotations/annotations.json",
      "assets/data/t.csv", "assets/images/b.png", "assets/images/a.png", "extra.md",
    ]);
    for (const [path, bytes] of previous.entries) {
      if (path !== "chapters/start.md" && path !== "manifest.json") expect(saved.entries.get(path)).toEqual(bytes);
    }
  });

  it("never writes an invalid manifest or drops a required translation", async () => {
    const fs = new MemoryFs();
    await expect(saveArchive("test.mdz", { manifest, content: "" }, fs)).rejects.toThrow(/de\/main.md/);
    for (const invalid of [
      { ...MINIMAL_MANIFEST, kernels: {} },
      { ...MINIMAL_MANIFEST, content: {} },
      { ...MINIMAL_MANIFEST, content: { entry_point: "manifest.json" } },
      { ...MINIMAL_MANIFEST, content: { entry_point: "../out.md" } },
    ]) {
      await expect(saveArchive("test.mdz", { manifest: invalid, content: "Text" }, fs)).rejects.toThrow(ArchiveSaveError);
    }
    expect(fs.peek("test.mdz")).toBeUndefined();
  });

  it("rejects invalid UTF-8, duplicate JSON keys and unsafe member names", async () => {
    const fs = new MemoryFs();
    const malformed: Array<Record<string, Uint8Array>> = [
      { "document.md": new Uint8Array([0xff]) },
      { "manifest.json": enc.encode('{"key":1,"key":2}') },
      { "assets/../x": enc.encode("asset") },
    ];
    for (const override of malformed) {
      fs.seed("invalid.mdz", buildMdz(override));
      await expect(openArchive("invalid.mdz", fs)).rejects.toThrow(ArchiveOpenError);
    }
  });

  it("places even integer-named ZIP members after manifest.json", async () => {
    const fs = new MemoryFs();
    await saveArchive("test.mdz", {
      manifest: MINIMAL_MANIFEST, content: "Content", assets: new Map([["123", enc.encode("X")]]),
    }, fs);
    const bytes = fs.peek("test.mdz")!;
    expect(dec.decode(bytes.slice(30, 30 + "manifest.json".length))).toBe("manifest.json");
  });
});
