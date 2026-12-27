import { Validator } from "@cfworker/json-schema";
import schema from "./manifest.schema.json" with { type: "json" };

const validator = new Validator(schema, "2020-12");

export function legacyManifestErrors(input) {
  if (typeof input?.mdz_version !== "string" || !input.mdz_version.startsWith("1.")) {
    return ["Expected a normalized MDZ 1.x version"];
  }
  return validator.validate(input).errors.map(({ instanceLocation, error }) => instanceLocation + ": " + error);
}

export function isValidLegacyManifest(input) {
  return legacyManifestErrors(input).length === 0;
}
