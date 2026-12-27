/**
 * MDZ archive loader — reads a ZIP blob / ArrayBuffer / URL into an in-memory
 * map of path -> Uint8Array. Uses `fflate` (8KB gzipped) instead of JSZip
 * (40KB+ gzipped) to fit the viewer's size budget.
 *
 * Normalize the legacy version field on read while retaining the original
 * archive entries for byte-level integrity checks.
 */

import { unzipSync } from "fflate";
import {
  archiveErrors, assetFiles, byHashDigest, contentFiles, digestHex, manifestChecksumBytes,
  parseManifest as parseManifestJSON, validArchivePath, type ArchiveMember,
} from "@mdz-format/validation/archive";
import { isValidLegacyManifest } from "@mdz-format/validation/legacy";
import { isValidManifest } from "./validate-manifest.js";
import type { AssetEntry, Manifest } from "./manifest-types.js";
import { parseReferences, type CslEntry } from "./references.js";
import { defaultArchiveCache, type ArchiveCache } from "./archive-cache.js";

// ---------------------------------------------------------------------------
// ZIP-bomb + path-traversal defenses (threat-model T3 + T4)
// ---------------------------------------------------------------------------
//
// These limits are INTENTIONALLY conservative for the browser viewer.
// Bumping them requires a threat-model review — the size of an archive
// is attacker-controlled, and a 2 GB inflation on a shared viewer tab
// would make the browser unresponsive.

/** Maximum total inflated size across all archive entries. */
const MAX_TOTAL_INFLATED_BYTES = 500 * 1024 * 1024; // 500 MB

/** Threshold for logging a "large archive" warning. */
const WARN_INFLATED_BYTES = 50 * 1024 * 1024; // 50 MB

/** Maximum number of entries in the archive (ZIP-bomb shape #2). */
const MAX_ENTRY_COUNT = 10_000;

export interface LoadedArchive {
  manifest: Manifest;
  /** Populate a deferred entry before getAssetURL when streaming. */
  loadAsset?: (path: string) => Promise<void>;
  /**
   * Read-only map of archive-relative path -> inflated bytes.
   *
   * Typed `ReadonlyMap` to prevent callers from mutating the archive
   * after load (e.g., deleting manifest.json to corrupt a subsequent
   * re-render). The underlying Map is not deep-frozen — the Uint8Array
   * views can still be mutated by a determined caller, but doing so
   * requires an explicit `entries.get(path)` + byte write, which is
   * clearly intentional.
   */
  entries: ReadonlyMap<string, Uint8Array>;
  /** The primary markdown content for the active locale/variant. */
  content: string;
  /** All available locale tags declared in the manifest. */
  localeTags: string[];
  /** The locale tag actually used to resolve `content`. */
  activeLocale: string | null;
  activeVariant?: string;
  /** All known files, including pending range requests. */
  paths?: ReadonlySet<string>;
  title?: string;
  /** Resolved paths and accessibility metadata for the current presentation. */
  assets?: ReadonlyMap<string, AssetEntry>;
  /**
   * CSL-JSON references parsed from `references.json` at archive root,
   * keyed by entry `id`. Empty record when the archive carries no
   * `references.json` or it failed to parse — citation rendering falls
   * back to visible `[?key]` markers in that case.
   */
  references: Readonly<Record<string, CslEntry>>;
}

/**
 * Thrown when an archive fails to parse or is missing required entries.
 * The viewer surfaces the `.userMessage` to end users; `.message` is the
 * technical detail for dev consoles.
 */
export class ArchiveLoadError extends Error {
  public readonly userMessage: string;
  constructor(technical: string, userMessage: string) {
    super(technical);
    this.name = "ArchiveLoadError";
    this.userMessage = userMessage;
  }
}

/**
 * Load an MDZ archive from any source the browser can turn into bytes.
 *
 * @param source ArrayBuffer | Uint8Array | Blob | string (URL)
 * @param opts.preferredLocales BCP 47 tags in preference order; the viewer
 *        resolves the first matching locale, else falls back per manifest.
 * @param opts.cache Optional override for the IndexedDB-backed cache
 *        (Phase 2.1 perf win — second load skips fetch).
 *        When `source` is a URL, the loader checks the cache first;
 *        on a miss it stores only successfully loaded archives. Pass `null` to opt out of
 *        caching entirely.
 */
export async function loadArchive(
  source: ArrayBuffer | Uint8Array | Blob | string,
  opts: {
    preferredLocales?: readonly string[];
    preferredVariant?: string;
    cache?: ArchiveCache | null;
    streaming?: boolean;
  } = {},
): Promise<LoadedArchive> {
  // Cache is consulted ONLY for URL sources — for ArrayBuffer / Blob
  // / Uint8Array the caller already has the bytes; caching them
  // would only help if THIS process re-loads the same Blob, which
  // doesn't happen in practice.
  const cache: ArchiveCache | null =
    opts.cache === undefined ? defaultArchiveCache() : opts.cache;
  const cacheKey = typeof source === "string" ? source : null;
  const cached = cacheKey !== null && cache ? await cache.get(cacheKey) : null;
  const remote = opts.streaming && !cached && typeof source === "string"
    ? new URL(source, globalThis.location?.href) : null;
  const ranges = remote && /^https?:$/.test(remote.protocol)
    ? await openRanges(remote.href) : null;
  const bytes = ranges ? null : cached ?? await toBytes(source);
  const entries = ranges ? ranges.entries : inflateZip(bytes!);

  const manifestBytes = entries.get("manifest.json");
  if (!manifestBytes) {
    throw new ArchiveLoadError(
      "archive is missing manifest.json",
      "This file is not a valid MDZ archive — manifest.json is missing.",
    );
  }
  const manifest = parseManifest(manifestBytes);
  if (manifest.mdz_version.startsWith("2.")) {
    // Out-of-order archives remain readable. §10.2 is a writer requirement.
    const members = ranges?.members ?? Array.from(entries, ([name, bytes]) => ({ name, size: bytes.byteLength }));
    const errors = archiveErrors(manifest, members, false);
    if (errors.length) throw new ArchiveLoadError(errors[0], "Invalid archive. " + errors[0]);
    const sizes = new Map(members.map(item => [item.name, item.size]));
    for (const { asset } of assetFiles(manifest)) {
      if (asset.size_bytes !== undefined && asset.size_bytes !== sizes.get(asset.path)) {
        throw new ArchiveLoadError("Asset size mismatch", "Incorrect asset size for " + asset.path);
      }
    }
    for (const { path } of contentFiles(manifest)) {
      if (!entries.has(path)) await ranges?.loadAsset(path);
    }
    for (const declaration of manifest.content.includes ?? []) {
      const path = declaration.target.split("#", 1)[0];
      if (!entries.has(path) && validArchivePath(path)) await ranges?.loadAsset(path);
    }
    if (manifest.document.content_id) {
      verifyDigest(entries.get(manifest.content.entry_point)!, manifest.document.content_id, "Document");
    }
  }
  const resolved = resolveContent(manifest, entries, opts.preferredLocales ?? [], opts.preferredVariant);
  const paths = new Set([...entries.keys(), ...(ranges?.pending.keys() ?? [])]);
  const { assets, hashes } = await indexAssets(manifest, paths, resolved.activeLocale ?? manifest.document.language);
  for (const [path, hash] of hashes) {
    const data = entries.get(path);
    if (data) verifyDigest(data, hash);
  }
  // references.json is optional. When absent, citations render as
  // visible `[?key]` markers; this matches the
  // spec/directives/references-csl.md "visible miss" rule.
  const referencesBytes = entries.get("references.json");
  const references = referencesBytes ? parseReferences(referencesBytes) : {};

  // A successful HTTP response can still contain an invalid archive.
  // Only cache new downloads after parsing so a retry can fetch a corrected file.
  if (bytes && cache && cacheKey !== null && cached === null) {
    void cache.put(cacheKey, bytes);
  }

  const loadAsset = ranges ? (path: string) => {
    const selected = assets.get(path)?.path ?? path;
    return ranges.loadAsset(selected, hashes.get(selected));
  } : undefined;
  return { manifest, entries, paths, ...resolved, assets, references, loadAsset };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function toBytes(
  source: ArrayBuffer | Uint8Array | Blob | string,
): Promise<Uint8Array> {
  if (source instanceof Uint8Array) return source;
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  if (typeof Blob !== "undefined" && source instanceof Blob) {
    return new Uint8Array(await source.arrayBuffer());
  }
  if (typeof source === "string") {
    const res = await fetch(source);
    if (!res.ok) {
      throw new ArchiveLoadError(
        `fetch ${source} -> ${res.status} ${res.statusText}`,
        `Couldn't download the archive (${res.status}).`,
      );
    }
    return new Uint8Array(await res.arrayBuffer());
  }
  throw new ArchiveLoadError(
    `unsupported source type: ${typeof source}`,
    "Internal error: the viewer received an archive in a format it can't read.",
  );
}

/** Check the directory before allocating any inflated entry, in either reader. */
function directoryGuard() {
  const seen = new Set<string>();
  let total = 0;
  return (name: string, size: number) => {
    const path = name.endsWith("/") ? name.slice(0, -1) : name;
    if (seen.has(path) || !validArchivePath(name)) {
      throw new ArchiveLoadError("Unsafe or duplicate ZIP entry: " + name, "Invalid archive directory.");
    }
    seen.add(path);
    total += size;
    if (seen.size > MAX_ENTRY_COUNT || total > MAX_TOTAL_INFLATED_BYTES) {
      throw new ArchiveLoadError("Inflation budget exceeded", "This archive is too large.");
    }
    if (total > WARN_INFLATED_BYTES && total - size <= WARN_INFLATED_BYTES) {
      console.warn("[mdz-viewer] Large archive, rendering may be slow on low-end devices.");
    }
  };
}

function inflateZip(bytes: Uint8Array): Map<string, Uint8Array> {
  const check = directoryGuard();
  const sizes = new Map<string, number>();
  try {
    const flat = unzipSync(bytes, {
      filter({ name, originalSize }) {
        check(name, originalSize);
        if (name.endsWith("/")) return false;
        sizes.set(name, originalSize);
        return true;
      },
    });
    const entries = new Map<string, Uint8Array>();
    for (const [name, size] of sizes) {
      const data = flat[name];
      if (data?.byteLength !== size) {
        throw new ArchiveLoadError("Entry length mismatch", "Invalid ZIP entry.");
      }
      entries.set(name, data);
    }
    return entries;
  } catch (e) {
    if (e instanceof ArchiveLoadError) throw e;
    throw new ArchiveLoadError(
      "zip inflate failed: " + (e as Error).message,
      "This file isn't a valid ZIP archive.",
    );
  }
}

function parseManifest(bytes: Uint8Array): Manifest {
  let raw: Record<string, unknown>;
  try {
    raw = parseManifestJSON(bytes);
  } catch (e) {
    throw new ArchiveLoadError(
      `manifest.json is not valid JSON: ${(e as Error).message}`,
      "The archive's manifest is corrupt (not valid JSON).",
    );
  }
  let parsed = raw;
  if ("mdx_version" in parsed) {
    if ("mdz_version" in parsed) {
      throw new ArchiveLoadError("Conflicting version fields", "Use a single manifest version field.");
    }
    const { mdx_version, ...fields } = parsed;
    parsed = { mdz_version: mdx_version, ...fields };
  }
  if (!isManifest(parsed)) {
    throw new ArchiveLoadError(
      "manifest.json fails schema validation",
      "The archive has an invalid or unsupported manifest.",
    );
  }
  const checksum = parsed.security?.integrity?.manifest_checksum;
  if (checksum && parsed.mdz_version.startsWith("2.")) {
    verifyDigest(manifestChecksumBytes(raw), checksum, "Manifest");
  }
  return parsed;
}

function isManifest(v: unknown): v is Manifest {
  if (typeof v !== "object" || v === null) return false;
  const obj = v as Record<string, unknown>;
  if (typeof obj.mdz_version !== "string") return false;
  return obj.mdz_version.startsWith("1.") ? isValidLegacyManifest(v) : isValidManifest(v);
}

/** BCP 47 tags are case-insensitive. Try progressively less-specific matches. */
function matchLocale<T extends { tag: string }>(available: T[], preferred: readonly string[]) {
  for (const tag of preferred) {
    let query = tag.toLowerCase();
    while (query) {
      const match = available.find(a => a.tag.toLowerCase() === query) ??
        available.find(a => a.tag.toLowerCase().startsWith(query + "-"));
      if (match) return match;
      query = query.slice(0, Math.max(0, query.lastIndexOf("-")));
    }
  }
}

function resolveContent(
  manifest: Manifest,
  entries: Map<string, Uint8Array>,
  preferred: readonly string[],
  preferredVariant?: string,
) {
  const { locales, variants } = manifest.content;
  const localeTags = locales?.available.map(l => l.tag) ?? [];
  const locale = locales && matchLocale(locales.available, [
    ...preferred, ...(globalThis.navigator?.languages ?? []), ...(locales.fallback ?? []), locales.default,
  ]);
  const activeLocale = locale?.tag ?? null;
  // Document variants describe the default locale. Never replace translated content.
  const variant = !locales || activeLocale?.toLowerCase() === locales.default.toLowerCase()
    ? variants?.find(v => v.id === preferredVariant) ?? variants?.find(v => v.id === "default") ?? variants?.[0]
    : undefined;
  const entryPoint = variant?.entry_point ?? locale?.entry_point ?? manifest.content.entry_point;
  const contentBytes = entries.get(entryPoint);
  if (!contentBytes) {
    // Distinguish "locale resolution exhausted (declared entry_point was
    // selected, it's not in the ZIP)" from "manifest points at a bogus
    // top-level entry_point". The former is an author / tooling bug
    // worth surfacing clearly.
    const isLocalePath =
      localeTags.length > 0 &&
      locales?.available.some((a) => a.entry_point === entryPoint);
    const technical = isLocalePath
      ? `locale ${activeLocale ?? "default"} points at entry_point "${entryPoint}" which is missing from the archive`
      : `archive is missing content entry_point: ${entryPoint}`;
    const userMessage = isLocalePath
      ? `The archive declares locale "${activeLocale ?? "default"}" (from ${localeTags.join(", ")}) but the file "${entryPoint}" isn't inside the ZIP.`
      : `The archive references "${entryPoint}" but that file isn't in the ZIP.`;
    throw new ArchiveLoadError(technical, userMessage);
  }
  try {
    const content = new TextDecoder("utf-8", { fatal: true }).decode(contentBytes);
    return { content, activeLocale, localeTags, activeVariant: variant?.id,
      title: variant?.title ?? locale?.title ?? manifest.document.title };
  } catch {
    throw new ArchiveLoadError("Invalid UTF-8 content", "The document contains invalid text.");
  }
}

/**
 * Get an asset as an object-URL Blob suitable for <img src>, <video src>,
 * etc. Caller is responsible for revoking via URL.revokeObjectURL when
 * the viewer disposes. Returns null if the path isn't in the archive.
 */
export function getAssetURL(
  archive: LoadedArchive,
  path: string,
): string | null {
  const selected = archive.assets?.get(path);
  const bytes = archive.entries.get(selected?.path ?? path);
  if (!bytes) return null;
  const mime = selected?.mime_type ?? lookupMime(archive, selected?.path ?? path);
  const blob = new Blob([bytes as BlobPart], { type: mime });
  return URL.createObjectURL(blob);
}

function lookupMime(archive: LoadedArchive, path: string): string {
  // Check the manifest's asset inventory first — authoritative MIME.
  const assets = archive.manifest.assets;
  if (assets) {
    for (const category of Object.values(assets)) {
      if (!Array.isArray(category)) continue;
      const hit = category.find((a) => a.path === path);
      if (hit?.mime_type) return hit.mime_type;
    }
  }
  // Fallback to extension-based guess for assets not in the inventory.
  return guessMimeFromPath(path);
}

const EXT_TO_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".csv": "text/csv",
  ".json": "application/json",
  ".pdf": "application/pdf",
  ".vtt": "text/vtt",
};

function guessMimeFromPath(path: string): string {
  const lower = path.toLowerCase();
  const hit = Object.entries(EXT_TO_MIME).find(([ext]) => lower.endsWith(ext));
  return hit ? hit[1] : "application/octet-stream";
}

/** HTTP archives keep media compressed on the server until first use. */
async function openRanges(source: string) {
  const { ZipReader, HttpReader, Uint8ArrayWriter, ERR_HTTP_RANGE } =
    await import("@zip.js/zip.js");
  const reader = new ZipReader(new HttpReader(source, {
    useRangeHeader: true, combineSizeEocd: true,
  }), { useWebWorkers: false, checkSignature: true });
  const entries = new Map<string, Uint8Array>();
  const pending = new Map<string, () => Promise<Uint8Array>>();
  const members: ArchiveMember[] = [];
  const check = directoryGuard();
  try {
    for await (const file of reader.getEntriesGenerator()) {
      const path = file.filename;
      check(path, file.uncompressedSize);
      members.push({ name: path, size: file.uncompressedSize });
      if (file.directory) continue;
      const read = async () => {
        const data = await file.getData(new Uint8ArrayWriter());
        if (data.byteLength !== file.uncompressedSize) {
          throw new ArchiveLoadError("Entry length mismatch", "Invalid ZIP entry.");
        }
        return data;
      };
      if (path.startsWith("assets/") && !/\.md$/i.test(path)) pending.set(path, read);
      else if (path.startsWith("history/")) pending.set(path, read);
      else entries.set(path, await read());
    }
  } catch (error) {
    if (error instanceof Error && error.message === ERR_HTTP_RANGE) return null;
    throw error;
  } finally {
    await reader.close();
  }
  const loading = new Map<string, Promise<void>>();
  async function loadAsset(path: string, hash?: string): Promise<void> {
    const read = pending.get(path);
    if (!read) return;
    if (!loading.has(path)) {
      loading.set(path, (async () => {
        const data = await read();
        if (hash) verifyDigest(data, hash);
        entries.set(path, data);
      })());
    }
    await loading.get(path);
  }
  return { entries, loadAsset, pending, members };
}

function verifyDigest(data: Uint8Array, hash: string, label = "Asset") {
  const algorithm = hash.split(":", 1)[0];
  if (!["sha256", "sha512", "blake3"].includes(algorithm)) {
    throw new ArchiveLoadError("Unsupported asset hash", "Cannot verify this asset in this browser.");
  }
  if (hash !== algorithm + ":" + digestHex(algorithm, data)) {
    throw new ArchiveLoadError(label + " hash mismatch", label + " failed verification.");
  }
}

/** Build the same inventory for whole downloads, cache hits and HTTP Range reads. */
async function indexAssets(manifest: Manifest, paths: Set<string>, language?: string) {
  const assets = new Map<string, AssetEntry>();
  const hashes = new Map<string, string>();
  function bindHash(path: string, hash: string) {
    if (hashes.has(path) && hashes.get(path) !== hash) {
      throw new ArchiveLoadError("Conflicting asset hashes", "This asset has conflicting checksums.");
    }
    hashes.set(path, hash);
  }
  for (const path of paths) {
    const hash = byHashDigest(path);
    if (hash) bindHash(path, hash);
  }

  const inventory: AssetEntry[] = Object.values(manifest.assets ?? {}).flat();
  for (const item of inventory) {
    const hash = item.content_hash ?? item.checksum;
    if (hash) bindHash(item.path, hash);
    for (const variant of item.variants ?? []) {
      if (variant.content_hash) bindHash(variant.path, variant.content_hash);
      assets.set(variant.path, variant);
    }
  }
  for (const item of inventory) {
    const localized = language && matchLocale(item.locales ?? [], [language]);
    if (localized && paths.has(localized.path)) {
      assets.set(item.path, { ...item, ...localized });
      continue;
    }
    const variant = await selectVariant(item, paths);
    assets.set(item.path, variant
      ? { ...item, ...variant, mime_type: variant.mime_type ?? guessMimeFromPath(variant.path) }
      : item);
  }
  return { assets, hashes };
}

async function selectVariant(item: AssetEntry, paths: Set<string>) {
  const navigator = globalThis.navigator as Navigator & { connection?: { saveData?: boolean } };
  const save = navigator?.connection?.saveData;
  const density = globalThis.devicePixelRatio || 1;
  const size = (asset: AssetEntry) => asset.size_bytes ?? Infinity;
  const distance = (asset: AssetEntry) => Math.abs(density - parseFloat(asset.density ?? "1x"));
  // Unrecognized formats, failed media queries and unavailable paths never
  // displace the author's fallback. Use browser feature detection for codecs.
  const candidates: AssetEntry[] = [];
  for (const v of item.variants ?? []) {
    if (!paths.has(v.path) || (v.media_conditions && !globalThis.matchMedia?.(v.media_conditions).matches)) continue;
    if (v.formats?.length) {
      const supported = await Promise.all(v.formats.map(async format => {
        const mime = format.includes("/") ? format : "image/" + format;
        if (/^image\/(png|jpeg|gif|svg\+xml)$/.test(mime)) return true;
        if (mime.startsWith("image/") && typeof ImageDecoder !== "undefined") {
          return ImageDecoder.isTypeSupported(mime).catch(() => false);
        }
        return typeof document !== "undefined" && Boolean(document.createElement("video").canPlayType(mime));
      }));
      if (!supported.some(Boolean)) continue;
    }
    candidates.push(v);
  }
  candidates.sort((a, b) => (save ? size(a) - size(b) : 0) ||
    Number(Boolean(b.media_conditions)) - Number(Boolean(a.media_conditions)) ||
    Number(Boolean(b.formats?.length)) - Number(Boolean(a.formats?.length)) ||
    distance(a) - distance(b) || size(a) - size(b));
  const best = candidates[0];
  if (!best || (save && size(item) <= size(best))) return;
  if (!save && !best.media_conditions && !best.formats?.length && best.density && distance(best) >= distance(item)) return;
  return best;
}
