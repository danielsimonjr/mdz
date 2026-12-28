/**
 * Pure archive I/O — open + save MDZ archives via injected `FsLike`
 * adapter. The Electron `main.ts` wires this against `node:fs/promises`;
 * tests wire it against an in-memory `Map<string, Uint8Array>`. The
 * decoupling lets the editor's open/save contracts be unit-tested
 * without spawning Electron's chrome.
 *
 * Mirrors the read-side surface the `<mdz-viewer>` web component
 * exposes (manifest + entries) but adds a save path that the viewer
 * doesn't need.
 */

import { unzipSync, Zip, ZipDeflate } from "fflate";
import { manifestErrors } from "@mdz-format/validation";
import { MATHTS_WORKBOOK } from "@mdz-format/validation/profiles";
import {
  archiveErrors, byHashDigest, contentFiles, digestHex, orderedMembers, parseManifest, validArchivePath,
} from "@mdz-format/validation/archive";

/**
 * Minimal filesystem surface the open / save path needs. Three calls;
 * everything else is pure in-memory work.
 */
export interface FsLike {
  readFile(path: string): Promise<Uint8Array>;
  writeFile(path: string, bytes: Uint8Array, exclusive?: boolean): Promise<void>;
  exists(path: string): Promise<boolean>;
}

export interface OpenedArchive {
  /** Source path (echoes the input — used by the renderer for window title). */
  path: string;
  /** Parsed `manifest.json`. */
  manifest: Record<string, unknown>;
  /** All archive entries as a path → bytes map. */
  entries: Map<string, Uint8Array>;
  /** UTF-8-decoded `document.md` (or whatever `content.entry_point` names). */
  content: string;
}

export interface SavePayload {
  manifest: Record<string, unknown>;
  /** Markdown body that becomes `document.md` (or `entry_point`) in the new archive. */
  content: string;
  /** Additional asset entries to include alongside the manifest + content. */
  assets?: ReadonlyMap<string, Uint8Array>;
}

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });
const markdown = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** fflate flattens duplicate names into a plain object. Validate before that step. */
function unpack(bytes: Uint8Array, deferred?: Map<string, number>) {
  const seen = new Set<string>();
  return unzipSync(bytes, { filter: ({ name, originalSize }) => {
    if (!validArchivePath(name) || name === "__proto__") throw new Error(`Invalid archive path: ${name}`);
    if (seen.has(name)) throw new Error(`Duplicate archive path: ${name}`);
    seen.add(name);
    if (deferred && /^assets\/.+\.(mp4|webm)$/i.test(name)) {
      deferred.set(name, originalSize);
      return false;
    }
    return true;
  } });
}

function schemaErrors(manifest: Record<string, unknown>): string[] {
  if (/^1\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?$/.test(String(manifest.mdz_version))) return [];
  return manifestErrors(manifest);
}

function members(entries: ReadonlyMap<string, Uint8Array>) {
  return Array.from(entries, ([name, bytes]) => ({ name, size: bytes.byteLength }));
}

/** Explicitly stream the sorted members. zipSync's object keys would put
 * integer-like filenames ahead of manifest.json, violating §10.2. */
export function zipOrdered(manifest: Record<string, unknown>, entries: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const ordered = orderedMembers(manifest, members(entries));
  const errors = archiveErrors(manifest, ordered);
  if (errors.length) throw new ArchiveSaveError(errors.join("; "));
  const chunks: Uint8Array[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw new ArchiveSaveError(error.message);
    chunks.push(chunk);
  });
  for (const { name } of ordered) {
    if (name === "__proto__") throw new ArchiveSaveError(`Unsupported archive path: ${name}`);
    const digest = byHashDigest(name);
    if (digest) {
      const [algorithm, expected] = digest.split(":");
      if (digestHex(algorithm, entries.get(name)!) !== expected) {
        throw new ArchiveSaveError(`Content-addressed file mismatch: ${name}`);
      }
    }
    const file = new ZipDeflate(name);
    zip.add(file);
    file.push(entries.get(name)!, true);
  }
  zip.end();
  return Buffer.concat(chunks);
}

/**
 * Open an MDZ archive at `path`. Returns parsed manifest + raw entry
 * map + decoded primary content. Throws on missing path, invalid ZIP,
 * missing manifest, or non-UTF-8 content.
 */
export async function openArchive(path: string, fs: FsLike, videos?: DeferredVideos): Promise<OpenedArchive> {
  if (!(await fs.exists(path))) {
    throw new ArchiveOpenError(`File not found: ${path}`);
  }
  const bytes = await fs.readFile(path);
  let raw: Record<string, Uint8Array>;
  try {
    raw = videos ? videos.open(bytes) : unpack(bytes);
  } catch (e) {
    throw new ArchiveOpenError(
      `Not a valid ZIP archive (${(e as Error).message})`,
    );
  }
  const entries = new Map<string, Uint8Array>(Object.entries(raw));
  const manifestBytes = entries.get("manifest.json");
  if (!manifestBytes) {
    throw new ArchiveOpenError("Archive is missing manifest.json");
  }
  let manifest: Record<string, unknown>;
  try {
    manifest = parseManifest(manifestBytes);
  } catch (e) {
    throw new ArchiveOpenError(
      `manifest.json is not valid JSON: ${(e as Error).message}`,
    );
  }
  if ("mdx_version" in manifest && "mdz_version" in manifest) {
    throw new ArchiveOpenError("Manifest contains conflicting version fields.");
  }
  const { mdx_version, ...canonical } = manifest;
  if (mdx_version !== undefined) canonical.mdz_version = mdx_version;
  const issues = schemaErrors(canonical);
  if (issues.length) throw new ArchiveOpenError("Invalid manifest: " + issues.join("; "));
  const all = members(entries);
  for (const [name, size] of videos?.sizes ?? []) all.push({ name, size });
  // Editors may repair non-streaming archives. Reorder on write.
  const errors = archiveErrors(canonical, all, false);
  if (errors.length) throw new ArchiveOpenError(errors.join("; "));
  const entryPoint = readManifestEntryPoint(manifest);
  try {
    for (const file of contentFiles(canonical)) {
      if (file.path !== entryPoint) markdown.decode(entries.get(file.path));
    }
    return { path, manifest, entries, content: markdown.decode(entries.get(entryPoint)) };
  } catch {
    throw new ArchiveOpenError("Invalid UTF-8 content in archive");
  }
}

export function isLegacyArchive(archive: Pick<OpenedArchive, "path" | "manifest">): boolean {
  return /\.mdx$/i.test(archive.path) || "mdx_version" in archive.manifest;
}

/** Use the original manifest even if the preview omits or forges frozen cell attributes. */
export function isWorkbookProfile(manifest: Record<string, unknown>): boolean {
  const document = manifest.document as { profile?: unknown } | undefined;
  return document?.profile === MATHTS_WORKBOOK.id;
}

/** A workbook's Markdown is a projection, and its profile forbids extra entries. */
export function assertEditableProfile(manifest: Record<string, unknown>): void {
  if (isWorkbookProfile(manifest)) {
    throw new ArchiveSaveError("MathTS workbook distributions are read-only. Edit the .mtsw source and export a new archive.");
  }
}

function assertCanonicalAnnotations(entries?: ReadonlyMap<string, Uint8Array>): void {
  const raw = entries?.get("annotations/annotations.json");
  if (!raw) return;
  let data;
  try {
    data = JSON.parse(dec.decode(raw));
  } catch {
    throw new ArchiveSaveError("Cannot check annotations/annotations.json. Repair the invalid JSON before saving.");
  }
  if (Array.isArray(data?.annotations) && data.annotations.some((item: unknown) =>
    item && typeof item === "object" && ("mdx:status" in item || "mdx:replies" in item))) {
    throw new ArchiveSaveError("Legacy annotation fields require conversion. Use mdz convert <input> -o <new.mdz>.");
  }
}

export function assertEditable(archive: OpenedArchive): void {
  assertEditableProfile(archive.manifest);
  if (isLegacyArchive(archive)) {
    throw new ArchiveSaveError("Legacy archives are read-only. Save a new .mdz copy first.");
  }
  assertCanonicalAnnotations(archive.entries);
}

function protectedSource(manifest: Record<string, unknown>, entries?: ReadonlyMap<string, Uint8Array>): boolean {
  const security = manifest.security as {
    signature?: unknown;
    signatures?: unknown[];
    integrity?: { manifest_checksum?: unknown };
  } | undefined;
  return Boolean(security?.signature || security?.signatures?.length ||
    security?.integrity?.manifest_checksum || entries?.has("security/signatures.json"));
}

/**
 * Save a new MDZ archive to `path` from a manifest + content + asset
 * payload. Keep unedited entries from the source, including custom locale
 * files, variants, styles, chapters, and independently persisted replies.
 */
export async function saveArchive(
  path: string,
  payload: SavePayload,
  fs: FsLike,
  previous?: OpenedArchive,
): Promise<void> {
  if (/\.mdx$/i.test(path)) throw new ArchiveSaveError("Legacy paths are read-only. Choose a new .mdz filename.");
  if ("mdx_version" in payload.manifest && "mdz_version" in payload.manifest) {
    throw new ArchiveSaveError("Manifest contains conflicting version fields.");
  }
  // The renderer may already have normalized its copy. Inspect the actual
  // source and the destination before serializing any replacement.
  assertEditableProfile(payload.manifest);
  if (previous && previous.path !== path) assertEditableProfile(previous.manifest);
  const destination = previous?.path === path ? previous :
    await fs.exists(path) ? await openArchive(path, fs, new DeferredVideos()) : undefined;
  if (destination) assertEditable(destination);
  const converting = (previous && isLegacyArchive(previous)) || "mdx_version" in payload.manifest;
  if (converting) {
    if (destination || !/\.mdz$/i.test(path)) throw new ArchiveSaveError("Choose a new .mdz filename.");
    if ((previous && protectedSource(previous.manifest, previous.entries)) ||
        protectedSource(payload.manifest, payload.assets)) {
      throw new ArchiveSaveError("Conversion could invalidate a signature or manifest checksum. Reissue the document in its authoring tool.");
    }
  }
  if (previous && previous !== destination) assertCanonicalAnnotations(previous.entries);
  if (payload.assets?.get("annotations/annotations.json") !== previous?.entries.get("annotations/annotations.json")) {
    assertCanonicalAnnotations(payload.assets);
  }
  const source = previous ?? destination;
  if (source && protectedSource(source.manifest)) {
    throw new ArchiveSaveError("Editing could invalidate a signature or manifest checksum. Reissue the document in its authoring tool.");
  }
  const { mdx_version, ...manifest } = payload.manifest;
  manifest.mdz_version ??= mdx_version ?? "2.0.0";
  const entryPoint = readManifestEntryPoint(manifest);
  if (entryPoint === "manifest.json") throw new ArchiveSaveError("Reserved entry_point: manifest.json");
  const content = enc.encode(payload.content);
  const document = manifest.document as { content_id?: string } | undefined;
  if (document?.content_id) {
    const algorithm = document.content_id.split(":")[0];
    manifest.document = { ...document, content_id: algorithm + ":" + digestHex(algorithm, content) };
  }
  const issues = schemaErrors(manifest);
  if (issues.length) throw new ArchiveSaveError("Invalid manifest: " + issues.join("; "));
  const out = new Map<string, Uint8Array>();
  for (const [name, bytes] of source?.entries ?? []) {
    if (name.startsWith("assets/") && payload.assets !== undefined) continue;
    out.set(name, bytes);
  }
  out.set("manifest.json", enc.encode(JSON.stringify(manifest, null, 2)));
  out.set(entryPoint, content);
  for (const [assetPath, bytes] of payload.assets ?? []) {
    if (assetPath === "manifest.json" || assetPath === entryPoint) {
      throw new ArchiveSaveError(`Asset path "${assetPath}" collides with reserved canonical entry`);
    }
    if (out.has(assetPath) && (assetPath.startsWith("annotations/") || assetPath === "security/signatures.json")) {
      continue; // Replies are persisted independently. Preserve their original bytes.
    }
    out.set(assetPath, bytes);
  }
  for (const file of contentFiles(manifest)) {
    try {
      markdown.decode(out.get(file.path));
    } catch {
      throw new ArchiveSaveError(`Invalid UTF-8 content: ${file.path}`);
    }
  }
  const zipped = zipOrdered(manifest, out);
  await fs.writeFile(path, zipped, converting);
}

function readManifestEntryPoint(manifest: Record<string, unknown>): string {
  const content = manifest.content as { entry_point?: unknown } | undefined;
  const ep = content?.entry_point;
  if (typeof ep === "string" && ep.length > 0) return ep;
  return "document.md"; // spec default
}

export class ArchiveOpenError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "ArchiveOpenError";
  }
}

export class ArchiveSaveError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "ArchiveSaveError";
  }
}

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

/**
 * In-memory `FsLike` for tests. Production code uses
 * `node:fs/promises` via a thin adapter in `main.ts`.
 */
export class MemoryFs implements FsLike {
  readonly #files = new Map<string, Uint8Array>();

  async readFile(path: string): Promise<Uint8Array> {
    const b = this.#files.get(path);
    if (!b) throw new Error(`MemoryFs: no such file: ${path}`);
    return b;
  }

  async writeFile(path: string, bytes: Uint8Array, exclusive?: boolean): Promise<void> {
    if (exclusive && this.#files.has(path)) throw new ArchiveSaveError("Choose a new .mdz filename.");
    this.#files.set(path, bytes);
  }

  async exists(path: string): Promise<boolean> {
    return this.#files.has(path);
  }

  /** Test-only: peek bytes a previous writeFile stored. */
  peek(path: string): Uint8Array | undefined {
    return this.#files.get(path);
  }

  /** Test-only: prepopulate. */
  seed(path: string, bytes: Uint8Array): void {
    this.#files.set(path, bytes);
  }
}

/** Keep the original compressed ZIP in main, never in the renderer. */
export class DeferredVideos {
  readonly sizes = new Map<string, number>();
  #source?: Uint8Array;

  open(source: Uint8Array) {
    this.sizes.clear();
    const entries = unpack(source, this.sizes);
    this.#source = this.sizes.size ? source : undefined;
    return entries;
  }

  read(path: string): Uint8Array {
    if (!this.#source || !this.sizes.has(path)) throw new ArchiveOpenError("Unknown video.");
    const data = unzipSync(this.#source, { filter: entry => entry.name === path })[path];
    if (!data || data.length !== this.sizes.get(path)) throw new ArchiveOpenError("Invalid video.");
    return data;
  }
}
