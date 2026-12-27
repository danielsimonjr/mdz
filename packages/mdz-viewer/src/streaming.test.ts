import { expect, it, vi, afterEach } from "vitest";
import { zipSync } from "fflate";
import { loadArchive } from "./archive.js";
import { DOMParser } from "linkedom";
import { observeMedia } from "./lazy-media.js";
import { renderMarkdown } from "./render.js";

const enc = new TextEncoder();
const video = "assets/video/clip.mp4";
function fixture(hash?: string) {
  return zipSync({
    "manifest.json": enc.encode(JSON.stringify({
      mdx_version: "2.0.0", document: {
        id: "00000000-0000-4000-8000-000000000001", title: "Streaming",
        created: "2026-01-01T00:00:00Z", modified: "2026-01-01T00:00:00Z",
      },
      content: { entry_point: "document.md" },
      assets: { video: [{path: video, content_hash: hash}] },
    })),
    "document.md": enc.encode("# Hello"),
    [video]: new Uint8Array(300000),
  }, {level: 0});
}

function serve(bytes: Uint8Array) {
  let transferred = 0;
  vi.stubGlobal("fetch", async (_url: string, opts: RequestInit) => {
    const range = new Headers(opts.headers).get("Range")!;
    const [, start, end] = /^bytes=(\d*)-(\d*)$/.exec(range)!;
    const first = start ? Number(start) : Math.max(0, bytes.length - Number(end));
    const last = start && end ? Number(end) : bytes.length - 1;
    const body = bytes.slice(first, last + 1);
    transferred += body.length;
    return new Response(body, { status: 206, headers: {
      "Accept-Ranges": "bytes",
      "Content-Range": `bytes ${first}-${last}/${bytes.length}`,
      "Content-Length": String(body.length),
    }});
  });
  return () => transferred;
}
const url = "https://example.org/doc.mdz";
const options = { streaming: true, cache: null };
afterEach(() => vi.unstubAllGlobals());

it("reads the manuscript before loading a video and reuses its bytes", async () => {
  const transferred = serve(fixture());
  const archive = await loadArchive(url, options);
  expect(archive.content).toBe("# Hello");
  expect(archive.manifest.mdz_version).toBe("2.0.0");
  expect(archive.manifest).not.toHaveProperty("mdx_version");
  expect(archive.entries.has(video)).toBe(false);
  expect(transferred()).toBeLessThan(100000);
  await archive.loadAsset!(video);
  expect(archive.entries.get(video)?.length).toBe(300000);
  const total = transferred();
  await archive.loadAsset!(video);
  expect(transferred()).toBe(total);
});

it("honors a declared SHA-512 digest and rejects an incorrect BLAKE3 digest", async () => {
  const digest = await crypto.subtle.digest("SHA-512", new Uint8Array(300000));
  const hex = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");
  serve(fixture("sha512:" + hex));
  const archive = await loadArchive(url, options);
  await archive.loadAsset!(video);
  expect(archive.entries.has(video)).toBe(true);
  serve(fixture("blake3:" + hex.slice(0, 64)));
  const invalid = await loadArchive(url, options);
  await expect(invalid.loadAsset!(video)).rejects.toThrow("hash mismatch");
  expect(invalid.entries.has(video)).toBe(false);
});

it("does not publish bytes that fail their declared hash", async () => {
  serve(fixture("sha256:" + "0".repeat(64)));
  const archive = await loadArchive(url, options);
  await expect(archive.loadAsset!(video)).rejects.toThrow("hash mismatch");
  expect(archive.entries.has(video)).toBe(false);
});

it("falls back to a full ZIP when Range is unsupported", async () => {
  vi.stubGlobal("fetch", async () => new Response(fixture() as BlobPart));
  expect((await loadArchive(url, options)).entries.has(video)).toBe(true);
});

it("waits for visibility before resolving a video and cleans up", async () => {
  vi.stubGlobal("DOMParser", DOMParser);
  let show!: () => void;
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(target: Element) {
      show = () => this.callback([{ target, isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
    disconnect() {}
    unobserve() {}
  });
  const html = renderMarkdown(`::video[src=${video}]{caption="My video"}`, {
    deferMedia: true, resolveAsset: () => null,
  });
  const host = new DOMParser().parseFromString(`<html><body>${html}</body></html>`, "text/html").body;
  const resolve = vi.fn(async () => "blob:test");
  const release = observeMedia(host, resolve);
  expect(resolve).not.toHaveBeenCalled();
  show();
  await Promise.resolve();
  expect(resolve).toHaveBeenCalledWith(video);
  expect(host.querySelector("video")?.getAttribute("src")).toBe("blob:test");
  release();
});

it("rejects manifests that contain both version keys", async () => {
  const bytes = zipSync({
    "manifest.json": enc.encode(JSON.stringify({
      mdz_version: "2.0.0", mdx_version: "2.0.0", document: {},
      content: { entry_point: "document.md" },
    })),
    "document.md": enc.encode("# Ambiguous"),
  });
  await expect(loadArchive(bytes)).rejects.toThrow("Conflicting version fields");
});
