import { generateKeyPairSync } from "node:crypto";
import { MATHTS_WORKBOOK } from "@mdz-format/validation/profiles";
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

it("blocks signed and unsigned annotation writes to read-only archives", () => {
  const { privateKey } = generateKeyPairSync("ed25519");
  for (const archive of [
    { ...opened, path: "old.MDX" },
    { ...opened, manifest: { ...opened.manifest, mdx_version: "1.1.0" } },
    { ...opened, manifest: { document: { ...opened.manifest.document, profile: MATHTS_WORKBOOK.id } } },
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

it("persists a signed quote and message against the saved custom manuscript", () => {
  const source = "chapters/main.md";
  const content = "Before\r\nSelected text after";
  const archive = {
    ...opened, content, manifest: { ...opened.manifest, content: { entry_point: source } },
    entries: new Map([...opened.entries, [source, new TextEncoder().encode(content)] as const]),
  };
  const selector = { type: "TextQuoteSelector", exact: "Selected text", prefix: "Before\n", suffix: " after" };
  const comment = {
    id: path, type: "Annotation", role: "reviewer", motivation: "commenting",
    target: { source, selector }, body: { type: "TextualBody", format: "text/plain", value: "Explain this." },
  };
  const pair = generateKeyPairSync("ed25519");
  const saved = unzipSync(appendAnnotation(archive, path, JSON.stringify(comment), pair.privateKey).zip);
  expect(JSON.parse(new TextDecoder().decode(saved[path]))).toMatchObject(comment);
  expect(saved[source]).toEqual(archive.entries.get(source));
  const index = JSON.parse(new TextDecoder().decode(saved["security/signatures.json"]));
  expect(verifyAnnotation(index.signatures[0].jws, { ...archive, entries: new Map(Object.entries(saved)) },
    path, pair.publicKey)).toBe(true);
  for (const change of [
    { target: { source: "wrong.md", selector } },
    { target: { source, selector: { ...selector, exact: "missing" } } },
    { target: { source, selector: { ...selector, prefix: "wrong" } } },
    { target: { source } },
    { body: { ...comment.body, value: "  " } },
  ]) {
    expect(() => appendAnnotation(archive, path, JSON.stringify({ ...comment, ...change }))).toThrow();
  }
  expect(() => appendAnnotation(archive, path, JSON.stringify({
    ...comment, role: "editor", motivation: "review-accept",
  }), pair.privateKey)).toThrow("Decisions require");
});
