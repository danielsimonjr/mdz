import { Validator } from "@cfworker/json-schema";
import schema from "./manifest-v2.schema.json" with { type: "json" };

// Interpret a fixed local schema. No remote references or runtime code generation.
const validator = new Validator(schema, "2020-12");

const filePath = new RegExp(schema.$defs.archivePath.pattern, "u");

// The authority in mdz:// can be a URN containing colons, not a URL port.
function validInclude(target) {
  if (/^https:\/\//i.test(target)) {
    if (!/^https:\/\/[^/?#]+/i.test(target) || /[\s\\]/u.test(target)) return false;
    try {
      return Boolean(new URL(target).hostname);
    } catch {
      return false;
    }
  }
  const [path] = target.split("#", 1);
  const external = /^mdz:\/\/([^/?#\s\\]+)(?:\/(.+))?$/i.exec(path);
  if (external && !external[2]) return true;
  const file = external ? external[2] : path;
  return filePath.test(file) && [...file].length <= 255;
}

export function manifestErrors(input) {
  const result = validator.validate(input);
  if (!result.valid) {
    return result.errors.map(({ instanceLocation, error }) => instanceLocation + ": " + error);
  }

  const errors = [];
  const { content, assets, security } = input;
  const checkUnique = (items, field, path) => {
    const keys = new Set();
    for (const item of items ?? []) {
      const key = field === "tag" ? item.tag.toLowerCase() : item[field];
      if (keys.has(key)) errors.push(path + ": duplicate " + field + " " + key);
      keys.add(key);
    }
    return keys;
  };
  const locales = content.locales;
  if (locales) {
    const tags = checkUnique(locales.available, "tag", "content.locales.available");
    if (!tags.has(locales.default.toLowerCase())) {
      errors.push("content.locales.default must identify an available locale");
    }
  }
  checkUnique(content.variants, "id", "content.variants");
  checkUnique(content.includes, "id", "content.includes");
  for (const include of content.includes ?? []) {
    if (!validInclude(include.target)) errors.push("Invalid include target: " + include.target);
    if (/^(https|mdz):\/\//i.test(include.target) && include.trusted && !include.content_hash) {
      errors.push("Trusted external include requires content_hash: " + include.id);
    }
  }
  for (const group of Object.values(assets ?? {})) {
    for (const asset of group) {
      checkUnique(asset.locales, "tag", asset.path + ".locales");
      if (asset.checksum && asset.content_hash && asset.checksum !== asset.content_hash) {
        errors.push(asset.path + ": checksum conflicts with content_hash");
      }
    }
  }

  const integrity = security?.integrity;
  if (integrity?.algorithm && integrity.manifest_checksum &&
      !integrity.manifest_checksum.startsWith(integrity.algorithm + ":")) {
    errors.push("security.integrity.algorithm conflicts with manifest_checksum");
  }
  // A correctly shaped chain does not establish that any signature is valid.
  security?.signatures?.forEach((entry, index) => {
    if ((index > 0) !== (entry.prev_signature !== undefined)) {
      errors.push("security.signatures[" + index + "]: only subsequent entries require prev_signature");
    }
  });
  return errors;
}

export function isValidManifest(input) {
  return manifestErrors(input).length === 0;
}
