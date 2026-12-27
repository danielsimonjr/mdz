import canonicalize from "canonicalize";
import { blake3 } from "@noble/hashes/blake3.js";
import { sha256, sha512 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

/** Return lowercase hex for an uncompressed file or a canonical manifest. */
export function digestHex(algorithm, bytes) {
  switch (algorithm) {
    case "sha256": return bytesToHex(sha256(bytes));
    case "sha512": return bytesToHex(sha512(bytes));
    case "blake3": return bytesToHex(blake3(bytes));
    default: throw new Error(`Unsupported digest algorithm: ${algorithm}`);
  }
}

/** §9.6 preserves the exact parsed field spellings and both parent objects. */
export function manifestChecksumBytes(manifest) {
  if (!manifest?.security?.integrity) throw new Error("Missing security.integrity");
  const { manifest_checksum, ...integrity } = manifest.security.integrity;
  const payload = { ...manifest, security: { ...manifest.security, integrity } };
  return new TextEncoder().encode(canonicalize(payload));
}

/** JSON.parse keeps only the last value of a repeated key. For manifest
 * checksums this would silently change which data was authenticated. Let
 * JSON.parse enforce the grammar, then scan its valid input for duplicate
 * keys per object, decoding escapes before comparing their names. */
export function parseManifest(bytes) {
  const json = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const manifest = JSON.parse(json);
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error("Expected a manifest object");
  }
  const stack = [];
  for (let i = 0; i < json.length; i++) {
    if (json[i] === "{") stack.push(new Set());
    if (json[i] === "}") stack.pop();
    if (json[i] !== '"') continue;
    const start = i++;
    while (json[i] !== '"') {
      if (json[i] === "\\") i++;
      i++;
    }
    let next = i + 1;
    while (/\s/.test(json[next])) next++;
    if (json[next] !== ":") continue;
    const key = JSON.parse(json.slice(start, i + 1));
    const keys = stack[stack.length - 1];
    if (keys.has(key)) throw new Error(`Duplicate manifest key: ${key}`);
    keys.add(key);
  }
  return manifest;
}

// ZIP-library-independent checks. Members are in local-header order, with
// uncompressed sizes. Validate the manifest separately before checking links.
export function validArchivePath(path) {
  if (typeof path !== "string" || !path || [...path].length > 255 || /[\x00-\x1f\x7f-\x9f\ud800-\udfff\\<>:"|?*]/u.test(path)) return false;
  const name = path.endsWith("/") ? path.slice(0, -1) : path;
  return name.split("/").every(part => part.length > 0 && !/[. ]$/.test(part));
}

/** §9.2 allows an optional advisory extension after the digest. */
export function byHashDigest(path) {
  const match = /^assets\/by-hash\/(sha256|sha512|blake3)\/([a-f0-9]+)(?:\.[^/]+)?$/.exec(path);
  if (!match || match[2].length !== (match[1] === "sha512" ? 128 : 64)) return null;
  return match[1] + ":" + match[2];
}

function list(value) {
  return Array.isArray(value) ? value : [];
}

/** Scan each distinct content file once, including shared default locales. */
export function contentFiles(manifest) {
  const content = manifest?.content;
  const primary = content?.entry_point ?? "document.md";
  const paths = new Map([[primary, null]]);
  for (const locale of list(content?.locales?.available)) {
    if (locale?.entry_point && !paths.has(locale.entry_point)) paths.set(locale.entry_point, locale.tag);
  }
  for (const variant of list(content?.variants)) {
    if (variant?.entry_point && !paths.has(variant.entry_point)) paths.set(variant.entry_point, null);
  }
  return Array.from(paths, ([path, locale]) => ({ path, locale }));
}

/** Include files that only appear on a parent asset, such as image variants. */
export function assetFiles(manifest) {
  const files = [];
  for (const [category, items] of Object.entries(manifest?.assets ?? {})) {
    for (const asset of list(items)) {
      if (!asset || typeof asset !== "object") continue;
      files.push({ category, asset, kind: "asset" });
      for (const kind of ["variants", "locales", "captions"]) {
        for (const item of list(asset[kind])) {
          if (item && typeof item === "object") files.push({ category, asset: item, kind });
        }
      }
    }
  }
  return files;
}

/** Additional file references outside the regular asset and variant lists. */
export function supportFiles(manifest) {
  const files = [];
  const add = (path, field) => {
    if (path !== undefined) files.push({ path, field });
  };
  add(manifest?.document?.cover_image, "cover_image");
  for (const locale of list(manifest?.content?.locales?.available)) add(locale?.cover_image, "locale cover_image");
  for (const { category, asset, kind } of assetFiles(manifest)) {
    if (kind !== "asset") continue;
    if (category === "video") add(asset.poster, "poster");
    if (category === "audio") add(asset.transcript, "transcript");
    if (category === "models") {
      add(asset.preview, "preview");
      for (const key of ["textures", "binary_buffers"]) {
        for (const path of list(asset[key])) add(path, key);
      }
    }
    for (const key of ["long_description_path", "audio_description_track", "sign_language_track",
      "extended_descriptions", "transcript", "sonification", "tactile_alternative"]) {
      add(asset.accessibility?.[key], "accessibility." + key);
    }
  }
  for (const file of list(manifest?.content?.additional_files)) add(file.path, "additional_files");
  for (const file of list(manifest?.interactivity?.scripts)) add(file.path, "script");
  for (const kernel of list(manifest?.interactivity?.kernels)) add(kernel.spec_path, "kernel spec_path");
  for (const key of ["versions_file", "graph_file"]) add(manifest?.history?.[key], key);
  return files;
}

function order(manifest) {
  const [main, ...alternatives] = contentFiles(manifest);
  const paths = new Set(alternatives.map(item => item.path));
  function group(name) {
    if (name === "manifest.json") return 0;
    if (name === main.path) return 1;
    if (paths.has(name)) return 2;
    if (name.endsWith("/")) return 7;
    if (name.startsWith("styles/")) return 3;
    if (name === "annotations/annotations.json") return 4;
    if (/^assets\/(data|fonts)\//.test(name)) return 5;
    if (name.startsWith("assets/")) return 6;
    return 7; // Other members are unconstrained after manifest.json.
  }
  function compare(a, b) {
    const rank = group(a.name);
    const diff = rank - group(b.name);
    if (diff) return diff;
    if (rank === 3) return byPath(a, b);
    if (rank === 6) return a.size - b.size;
    return 0;
  }
  return { group, compare };
}

function byPath(a, b) {
  // Compare scalar values (equivalent to lexicographic UTF-8), not JS's
  // UTF-16 code units. At each equal prefix both cursors have the same offset.
  for (let i = 0; i < Math.min(a.name.length, b.name.length);) {
    const cp = a.name.codePointAt(i);
    const diff = cp - b.name.codePointAt(i);
    if (diff) return diff;
    i += cp > 0xffff ? 2 : 1;
  }
  return a.name.length - b.name.length;
}

/** §10.2, with a deterministic tie-break for writers. */
export function orderedMembers(manifest, members) {
  const { compare } = order(manifest);
  return [...members].sort((a, b) => compare(a, b) || byPath(a, b));
}

export function archiveErrors(manifest, members, checkOrder = true) {
  const errors = [];
  const files = new Set();
  for (const { name } of members) {
    if (!validArchivePath(name)) errors.push(`Invalid archive path: ${name}`);
    if (name.startsWith("assets/by-hash/") && !name.endsWith("/") && !byHashDigest(name)) {
      errors.push(`Invalid content-addressed path: ${name}`);
    }
    if (files.has(name)) errors.push(`Duplicate archive path: ${name}`);
    files.add(name);
  }
  for (const name of files) {
    for (let pos = name.indexOf("/"); pos !== -1; pos = name.indexOf("/", pos + 1)) {
      if (files.has(name.slice(0, pos))) {
        errors.push(`File and directory paths collide: ${name.slice(0, pos)} and ${name}`);
        break;
      }
    }
  }
  if (!files.has("manifest.json")) errors.push("Missing required file: manifest.json");
  const requireFile = (path, label) => {
    if (!validArchivePath(path) || path.endsWith("/") || path === "manifest.json") {
      errors.push(`Invalid ${label} path: ${path}`);
    } else if (!files.has(path)) {
      errors.push(`Missing ${label} "${path}" in archive`);
    }
  };
  for (const { path } of contentFiles(manifest)) requireFile(path, "entry_point");
  for (const { asset } of assetFiles(manifest)) requireFile(asset.path, "asset");
  if (!/^1\./.test(manifest?.mdz_version)) {
    for (const { path, field } of supportFiles(manifest)) requireFile(path, field);
    if (files.has("history/graph.json") && manifest?.history?.graph_file !== "history/graph.json") {
      errors.push("history.graph_file must point to history/graph.json when present");
    }
  }
  if (checkOrder) {
    const { group, compare } = order(manifest);
    if (members[0]?.name !== "manifest.json") errors.push("manifest.json must be first in ZIP local-header order");
    let previous;
    for (const member of members) {
      if (group(member.name) === 7) continue;
      if (previous && compare(previous, member) > 0) {
        errors.push(`Invalid ZIP order (§10.2): ${member.name} must precede ${previous.name}`);
      }
      previous = member;
    }
  }
  return errors;
}
