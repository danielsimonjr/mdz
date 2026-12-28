// Keep the registry available in standalone CLI builds and offline installations.
import { Validator } from "@cfworker/json-schema";
import schema from "./profile.schema.json" with { type: "json" };
import core from "./profiles/mdz-core-v1.json" with { type: "json" };
import advanced from "./profiles/mdz-advanced-v1.json" with { type: "json" };
import paper from "./profiles/scientific-paper-v1.json" with { type: "json" };
import api from "./profiles/api-reference-v1.json" with { type: "json" };
import workbook from "./profiles/mathts-workbook-v1.json" with { type: "json" };
import workbookSchema from "./mathts-workbook-v1.schema.json" with { type: "json" };

const validator = new Validator(schema, "2020-12");
const registry = new Map();
for (const profile of [core, advanced, paper, api, workbook]) {
  const [, name, version] = profile.id.match(/profiles\/([^/]+)\/(v\d+)$/);
  for (const alias of [profile.id, name, name + "-" + version, name.replace(/^mdz-/, "")]) {
    registry.set(alias, profile);
  }
}

export function builtinProfile(name) {
  const profile = registry.get(name);
  return profile && structuredClone(profile);
}

export function profileErrors(input) {
  return validator.validate(input).errors.map(({ instanceLocation, error }) => instanceLocation + ": " + error);
}

const workbookValidator = new Validator(workbookSchema, "2020-12");
const rules = Object.fromEntries(workbook.validation_rules.map(({ rule, value }) => [rule, value]));
const paths = rules.zip_members_in_order;

/** Use the pinned local rules even when a custom profile file claims the same URI. */
export const MATHTS_WORKBOOK = Object.freeze({
  id: workbook.id,
  source: paths[2],
  maxBytes: rules.maximum_archive_bytes,
  maxManifestBytes: rules.maximum_member_bytes["manifest.json"],
});

/** Supplement normal MDZ validation with the closed v1 shape and member budgets.
 * Pass the original manifest and members in ZIP local order. The caller still
 * checks bytes and hashes. MathTS validates the ZIP envelope, YAML and preview. */
export function mathTSWorkbookErrors(manifest, members, archiveSize) {
  const result = workbookValidator.validate(manifest);
  const errors = result.errors.map(({ instanceLocation, error }) => instanceLocation + ": " + error);
  if (!Number.isSafeInteger(archiveSize) || archiveSize < 1 || archiveSize > MATHTS_WORKBOOK.maxBytes) {
    errors.push("Expected a ZIP file of at most 32 MiB");
  }
  if (members.length !== paths.length || paths.some((name, i) => members[i]?.name !== name)) {
    errors.push("Expected exactly these files in ZIP local order: " + paths.join(", "));
    return errors;
  }
  for (const { name, size } of members) {
    const limit = rules.maximum_member_bytes[name];
    if (!Number.isSafeInteger(size) || size < 1 || size > limit) {
      errors.push(name + " must contain between 1 and " + limit + " bytes");
    }
  }
  if (result.valid) {
    if (members[2].size !== manifest.assets.data[0].size_bytes) {
      errors.push("assets.data[0].size_bytes must equal the original workbook byte length");
    }
    for (const key of ["created", "modified"]) {
      const value = manifest.document[key];
      const date = new Date(value);
      if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) {
        errors.push("document." + key + " must be a UTC timestamp with milliseconds");
      }
    }
  }
  return errors;
}
