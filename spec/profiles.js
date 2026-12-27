// Keep the registry available in standalone CLI builds and offline installations.
import { Validator } from "@cfworker/json-schema";
import schema from "./profile.schema.json" with { type: "json" };
import core from "./profiles/mdz-core-v1.json" with { type: "json" };
import advanced from "./profiles/mdz-advanced-v1.json" with { type: "json" };
import paper from "./profiles/scientific-paper-v1.json" with { type: "json" };
import api from "./profiles/api-reference-v1.json" with { type: "json" };

const validator = new Validator(schema, "2020-12");
const registry = new Map();
for (const profile of [core, advanced, paper, api]) {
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
