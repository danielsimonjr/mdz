import { generateKeyPairSync } from "node:crypto";
import { unzipSync } from "fflate";
import { expect, it } from "vitest";
import { appendAnnotation, privateKey, verifyAnnotation } from "../src/main/annotation-signatures.js";

const path = "annotations/reply-1.json";
const json = JSON.stringify({ type: "Annotation", id: path, motivation: "replying", body: "Hello" });
const original = new TextEncoder().encode('{  "document": { "id": "doc" } }\n');
const opened = {
  path: "paper.mdz", content: "", manifest: { document: { id: "doc" } },
  entries: new Map([["manifest.json", original], ["document.md", new TextEncoder().encode("Manuscript")]]),
};

it("signs a detached reply, preserves original bytes and binds the document, path and key", () => {
  const pair = generateKeyPairSync("ed25519");
  const pem = Buffer.from(pair.privateKey.export({ type: "pkcs8", format: "pem" }));
  const key = privateKey(pem);
  expect(pem.every(b => b === 0)).toBe(true);
  const files = unzipSync(appendAnnotation(opened, path, json, key).zip);
  expect(files["manifest.json"]).toEqual(original);
  const { jws } = JSON.parse(new TextDecoder().decode(files["security/signatures.json"])).signatures[0];
  const signed = { ...opened, entries: new Map(Object.entries(files)) };
  expect(verifyAnnotation(jws, signed, path, pair.publicKey)).toBe(true);
  expect(verifyAnnotation(jws, signed, path, generateKeyPairSync("ed25519").publicKey)).toBe(false);
  signed.entries.set("annotations/other.json", files[path]);
  expect(verifyAnnotation(jws, signed, "annotations/other.json", pair.publicKey)).toBe(false);
  for (const name of ["manifest.json", "document.md", path]) {
    signed.entries.set(name, new Uint8Array());
    expect(verifyAnnotation(jws, signed, path, pair.publicKey)).toBe(false);
    signed.entries.set(name, files[name]);
  }
});

it("keeps unsigned replies optional and rejects incompatible keys or duplicate paths", () => {
  const files = unzipSync(appendAnnotation(opened, path, json).zip);
  expect(files["security/signatures.json"]).toBeUndefined();
  expect(() => privateKey(Buffer.from("invalid"))).toThrow("Ed25519");
  expect(() => appendAnnotation({...opened, entries: new Map(Object.entries(files))}, path, json)).toThrow("duplicate");
});

it.each(["review-accept", "review-reject", "review-request-changes"])(
  "requires a signed editor creator for %s and binds it to this manuscript",
  (motivation) => {
    const pair = generateKeyPairSync("ed25519");
    const decision = {
      id: path, type: "Annotation", role: "editor", motivation, target: { source: "document.md" },
    };
    const payload = JSON.stringify(decision);
    expect(() => appendAnnotation(opened, path, payload)).toThrow("Ed25519 key");
    for (const change of [{ role: "reader" }, { target: { source: "other.md" } }]) {
      expect(() => appendAnnotation(opened, path, JSON.stringify({...decision, ...change}), pair.privateKey))
        .toThrow("Decisions require");
    }
    const result = appendAnnotation(opened, path, payload, pair.privateKey);
    const files = unzipSync(result.zip);
    const { jws } = JSON.parse(new TextDecoder().decode(files["security/signatures.json"])).signatures[0];
    const signed = { ...opened, entries: new Map(Object.entries(files)) };
    expect(JSON.parse(result.annotationJson).creator.id).toMatch(/^urn:ietf:params:oauth:jwk-thumbprint:sha-256:/);
    expect(verifyAnnotation(jws, signed, path, pair.publicKey)).toBe(true);
    signed.entries.set("document.md", new TextEncoder().encode("Different version"));
    expect(verifyAnnotation(jws, signed, path, pair.publicKey)).toBe(false);
  },
);

it("blocks signed and unsigned annotation writes to legacy paths or manifests", () => {
  const { privateKey } = generateKeyPairSync("ed25519");
  for (const archive of [
    { ...opened, path: "old.MDX" },
    { ...opened, manifest: { ...opened.manifest, mdx_version: "1.1.0" } },
  ]) {
    expect(() => appendAnnotation(archive, path, json)).toThrow("read-only");
    expect(() => appendAnnotation(archive, path, json, privateKey)).toThrow("read-only");
    expect(archive.entries.has(path)).toBe(false);
  }
});

it("keeps earlier signed annotations when signing another canonical reply", () => {
  const pair = generateKeyPairSync("ed25519");
  const first = unzipSync(appendAnnotation(opened, path, json, pair.privateKey).zip);
  const next = "annotations/reply-2.json";
  const second = unzipSync(appendAnnotation(
    { ...opened, entries: new Map(Object.entries(first)) }, next,
    JSON.stringify({ ...JSON.parse(json), id: next }), pair.privateKey,
  ).zip);
  const archive = { ...opened, entries: new Map(Object.entries(second)) };
  const index = JSON.parse(new TextDecoder().decode(second["security/signatures.json"]));
  expect(index.signatures).toHaveLength(2);
  for (const signature of index.signatures) {
    expect(verifyAnnotation(signature.jws, archive, signature.path, pair.publicKey)).toBe(true);
  }
});
