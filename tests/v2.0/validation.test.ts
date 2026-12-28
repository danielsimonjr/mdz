import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import AdmZip from "adm-zip";
import { manifestErrors, isValidManifest } from "@mdz-format/validation";
import { archiveErrors, orderedMembers, parseManifest, validArchivePath, manifestChecksumBytes } from "@mdz-format/validation/archive";
import { builtinProfile, profileErrors, MATHTS_WORKBOOK, mathTSWorkbookErrors } from "@mdz-format/validation/profiles";
import { sigChainPrevHashV2 } from "../../cli/src/commands/verify.ts";
import vector from "../../spec/integrity-vectors.json";

const root = resolve(import.meta.dir, "../..");
const base = vector.manifest;
const signature = vector.previous_entry;
const linked = { ...signature, prev_signature: vector.prev_signature };

test("§3, §8 and §17 distinguish ambiguous declarations from valid alternatives", () => {
  expect(manifestErrors(base)).toEqual([]);
  const en = { tag: "en", entry_point: "document.md" };
  const short = { id: "short", entry_point: "summary.md" };
  const withContent = additions => ({ ...base, content: { ...base.content, ...additions } });
  expect(isValidManifest(withContent({ locales: { default: "EN", available: [en] } }))).toBe(true);
  for (const invalid of [
    { locales: { default: "de", available: [en] } },
    { locales: { default: "en", available: [en, { ...en, tag: "EN" }] } },
    { variants: [short, short] },
    { includes: [{ id: "unsafe", target: "../outside.md" }] },
    { includes: [{ id: "invalid", target: "http://example.org/file.md" }] },
    { includes: [{ id: "unsigned", target: "https://example.org/file.md", trusted: true }] },
    { includes: [{ id: "a", target: "one.md" }, { id: "a", target: "two.md" }] },
  ]) expect(isValidManifest(withContent(invalid))).toBe(false);
  for (const mdz_version of ["1.1.0", "2.0.01", "2.0.0-rc.1", "2.0.0\n", "2.1.0", "3.0.0"]) {
    expect(isValidManifest({ ...base, mdz_version })).toBe(false);
  }
  expect(isValidManifest({ ...base, mdz_version: "2.0.1" })).toBe(true);
  expect(() => parseManifest(Buffer.from('{"doc":{"id":1,"\\u0069d":2}}'))).toThrow(/duplicate/i);
  expect(() => parseManifest(Buffer.from([123, 34, 255, 34, 58, 48, 125]))).toThrow();
});

test("§2.3 paths agree across schema and archive checks", () => {
  for (const name of ["/a", "a//b", "./test", "a/../b", "a /b", "a\\b", "a:b", "a?b", "x.", "x\x01",
    "a\x85", "x".repeat(256), "😀".repeat(256), "a\u2028/../b"]) {
    expect(validArchivePath(name)).toBe(false);
    expect(isValidManifest({ ...base, content: { entry_point: name } })).toBe(false);
  }
  for (const name of ["a/b", "résumé.md", "😀".repeat(255)]) {
    expect(validArchivePath(name)).toBe(true);
    expect(isValidManifest({ ...base, content: { entry_point: name } })).toBe(true);
  }
  expect(isValidManifest({ ...base, content: { entry_point: "folder/" } })).toBe(false);
});

test("§10.2 ignores directory order and sorts styles, small assets and remaining media", () => {
  const m = { ...base, content: { ...base.content, variants: [{ id: "short", entry_point: "short.md" }] } };
  const names = ["manifest.json", "document.md", "short.md", "styles/a.css", "styles/דּ.css",
    "styles/📖.css", "annotations/annotations.json", "assets/data/example.csv", "assets/fonts/a",
    "assets/media/tiny", "assets/media/large", "history/other.json"];
  const rows = names.map((name, size) => ({ name, size }));
  expect(orderedMembers(m, [...rows].reverse())).toEqual(rows);
  expect(archiveErrors(m, rows)).toEqual([]);
  expect(archiveErrors(m, [rows[0], rows.at(-1)!, ...rows.slice(1, -1)])).toEqual([]);
  for (const bad of [rows.slice(1), rows.filter(e => e.name !== "short.md"), [...rows, rows[0]],
    [...rows, { name: "assets", size: 0 }], [rows[1], rows[0], ...rows.slice(2)], [...rows].reverse()]) {
    expect(archiveErrors(m, bad).length).toBeGreaterThan(0);
  }
});

test("§14 and §15 reject missing resources and undeclared provenance", () => {
  const members = ["manifest.json", "document.md", "media.mp3"].map(name => ({ name, size: 1 }));
  const audio = transcript => ({ ...base, assets: { audio: [{ path: "media.mp3", accessibility: { transcript } }] } });
  expect(isValidManifest(audio("../unsafe.txt"))).toBe(false);
  expect(archiveErrors(audio("notes.txt"), members).join(" ")).toContain("notes.txt");
  members.push({ name: "notes.txt", size: 1 });
  expect(archiveErrors(audio("notes.txt"), members)).toEqual([]);
  members.push({ name: "history/graph.json", size: 1 });
  expect(archiveErrors(audio("notes.txt"), members).join(" ")).toContain("history.graph_file");
});

test("§9 and §16 check aliases, link shape and both illustrative chains", () => {
  const asset = base.assets.data[0];
  const aliased = checksum => ({ ...base, assets: { data: [{ ...asset, checksum }] } });
  expect(isValidManifest(aliased(asset.content_hash))).toBe(true);
  expect(isValidManifest(aliased(base.document.content_id))).toBe(false);
  const security = s => ({ ...base, security: s });
  expect(isValidManifest(security({ signatures: [signature, linked] }))).toBe(true);
  for (const s of [{ signature: {}, signatures: [signature] }, { signatures: [linked] },
    { signatures: [signature, signature] }, { signatures: [] },
    { signatures: [{ ...signature, signature: "not base64" }] },
    { signatures: [{ ...signature, signature: "xyz" }] },
    { integrity: { ...base.security.integrity, algorithm: "sha512" } }]) {
    expect(isValidManifest(security(s))).toBe(false);
  }
  expect(new TextDecoder().decode(manifestChecksumBytes(base))).toBe(vector.canonical_manifest);
  expect("sha256:" + sigChainPrevHashV2(signature)).toBe(linked.prev_signature);
  const doc = readFileSync(join(root, "spec/MDZ_FORMAT_SPECIFICATION_v2.0.md"), "utf8");
  let chains = 0;
  for (const [, body] of doc.matchAll(/\x60{3}json\n([\s\S]*?)\n\x60{3}/g)) {
    const m = JSON.parse(body);
    if (m.mdz_version) expect(manifestErrors(m)).toEqual([]);
    if (!m.security?.signatures) continue;
    const [first, second] = m.security.signatures;
    expect(second.prev_signature).toBe("sha256:" + sigChainPrevHashV2(first));
    chains++;
  }
  expect(chains).toBe(2);
});

test("§13 bundled profiles resolve offline by short name or URI", () => {
  for (const name of ["core", "advanced", "api-reference", "scientific-paper", "mathts-workbook"]) {
    const profile = builtinProfile(name)!;
    expect(profileErrors(profile)).toEqual([]);
    expect(builtinProfile(String(profile.id))).toEqual(profile);
    expect(profileErrors({ ...profile, version: "1" }).length).toBeGreaterThan(0);
  }
  expect(builtinProfile("constructor")).toBeUndefined();
});

function runArchive(entries, ...args: string[]) {
  const directory = mkdtempSync(join(tmpdir(), "mdz-v2-"));
  try {
    const file = join(directory, "sample.mdz");
    const zip = new AdmZip({ noSort: true });
    for (const [name, data] of Object.entries(entries)) zip.addFile(name, Buffer.from(data as string));
    zip.writeZip(file);
    const p = spawnSync(process.execPath, [join(root, "cli/src/index.ts"), ...args, file],
      { encoding: "utf8", cwd: directory });
    return { code: p.status, output: p.stdout + p.stderr };
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
}

test("§9 reference strings survive CLI verification, mutations fail independently", () => {
  function verify(manifest = base, files = vector.files) {
    return runArchive({ "manifest.json": JSON.stringify(manifest, null, 2), ...files },
      "verify", "--offline", "--allow-unverified-signatures");
  }
  const ok = verify();
  expect(ok.code, ok.output).toBe(0);
  for (const [result, field] of [
    [verify({ ...base, custom: { ...base.custom, amount: 1.5 } }), "manifest_checksum"],
    [verify(base, { ...vector.files, "document.md": vector.files["document.md"].trim() }), "content_id"],
    [verify(base, { ...vector.files, "assets/data/example.csv": "3,2\n" }), "example.csv"],
  ] as const) {
    expect(result.code, result.output).not.toBe(0);
    expect(result.output).toContain(field);
  }
}, 30000);

test("the scientific paper template passes the CLI subset and missing bibliography fails", () => {
  const folder = join(root, "examples/scientific-paper/source");
  const files = Object.fromEntries(["manifest.json", "document.md", "assets/data/series.csv", "references.json"]
    .map(name => [name, readFileSync(join(folder, name))]));
  const args = ["validate", "--profile", JSON.parse(files["manifest.json"].toString()).document.profile];
  const ok = runArchive(files, ...args);
  expect(ok.code, ok.output).toBe(0);
  expect(ok.output).toContain("Partial profile check");
  delete files["references.json"];
  const missing = runArchive(files, ...args);
  expect(missing.code).not.toBe(0);
  expect(missing.output).toContain("references.json");
}, 30000);

const workbookFile = join(root, "examples/v2/mathts-workbook.mdz");

test("§13 MathTS binds a single inactive source and preview with independent hashes and budgets", () => {
  const bytes = readFileSync(workbookFile);
  const zip = new AdmZip(bytes);
  const m = JSON.parse(zip.readAsText("manifest.json"));
  const members = zip.getEntries().sort((a, b) => a.header.offset - b.header.offset)
    .map(entry => ({ name: entry.entryName, size: entry.header.size }));
  const profile = builtinProfile("mathts-workbook-v1")!;
  expect(profile.id).toBe("https://mdz-format.org/profiles/mathts-workbook/v1");
  expect(m.document.profile).toBe(profile.id);
  expect(m.document.language).toBe("en");
  for (const language of ["en-GB", "zh-Hant"]) {
    const document = { ...m.document, language };
    expect(mathTSWorkbookErrors({ ...m, document }, members, bytes.length)).toEqual([]);
  }
  expect(m.extensions.mathts.config.source).toBe(MATHTS_WORKBOOK.source);
  expect(mathTSWorkbookErrors(m, members, bytes.length)).toEqual([]);
  expect(mathTSWorkbookErrors({ ...m, assets: { ...m.assets, fonts: [] } }, members, bytes.length)).toEqual([]);

  const source = m.assets.data[0];
  const changed = (fields: object) => ({ assets: { data: [{ ...source, ...fields }] } });
  for (const change of [
    { mdz_version: "2.0.1" },
    { document: { ...m.document, language: "en_US" } },
    { document: { ...m.document, profile: "https://example.org/profiles/other/v1" } },
    { document: { ...m.document, created: "2026-02-30T00:00:00.000Z" } },
    { document: { ...m.document, content_id: "blake3:" + "0".repeat(64) } },
    { content: { ...m.content, extensions: ["cell", "include"] } },
    { extensions: { mathts: { version: "1.0.0", config: { ...m.extensions.mathts.config, preview: "unknown" } } } },
    { assets: { data: [source, source] } },
    { assets: { data: [source], images: [source] } },
    changed({ path: "assets/data/other.mtsw" }), changed({ mime_type: "text/plain" }),
    changed({ size_bytes: source.size_bytes + 1 }), changed({ encoding: "utf-16" }),
    changed({ content_hash: "sha512:" + "f".repeat(128) }),
    { security: { permissions: { ...m.security.permissions, allow_kernels: true } } },
    { security: { permissions: {} } }, { custom: {} },
  ]) {
    expect(mathTSWorkbookErrors({ ...m, ...change }, members, bytes.length).length).toBeGreaterThan(0);
  }
  for (const list of [members.slice(0, 2), [...members].reverse(), [...members, { name: "extra", size: 1 }]]) {
    expect(mathTSWorkbookErrors(m, list, bytes.length).length).toBeGreaterThan(0);
  }
  expect(mathTSWorkbookErrors(m, members, 32 * 1024 * 1024 + 1).length).toBeGreaterThan(0);
  for (const [i, limit] of [65536, 16777216, 8388608].entries()) {
    const over = members.map((member, j) => i === j ? { ...member, size: limit + 1 } : member);
    expect(mathTSWorkbookErrors(m, over, bytes.length).join(" ")).toContain(members[i].name);
  }
});

test("MathTS CLI validation is offline, automatic and explicitly partial", () => {
  for (const args of [[], ["--profile", "mathts-workbook-v1"], ["--profile", MATHTS_WORKBOOK.id]]) {
    const p = spawnSync(process.execPath, [join(root, "cli/src/index.ts"), "validate", workbookFile, ...args],
      { encoding: "utf8", cwd: tmpdir() });
    expect(p.status, p.stdout + p.stderr).toBe(0);
    expect(p.stdout).toContain("Partial profile check for MathTS Workbook");
    expect(p.stdout).toContain("YAML");
  }
  const zip = new AdmZip(workbookFile);
  const m = JSON.parse(zip.readAsText("manifest.json"));
  const source = MATHTS_WORKBOOK.source;
  const files = { "document.md": zip.readFile("document.md"), [source]: zip.readFile(source) };
  const run = (manifest, extra, ...args: string[]) => runArchive(
    { "manifest.json": JSON.stringify(manifest), ...files, ...extra }, "validate", ...args);
  const undeclared = { ...m, document: { ...m.document, profile: undefined } };
  expect(run(undeclared, {}, "--profile", "mathts-workbook-v1").code).toBe(1);
  const active = { ...m, security: { permissions: { ...m.security.permissions, allow_scripts: true } } };
  expect(run(active, {}).code).toBe(1);
  expect(run(active, {}, "--profile", "core").code).toBe(1);
  expect(run(m, { "other.mtsw": "cells: []" }).code).toBe(1);
  const damaged = Buffer.from(files[source]!);
  damaged[0] ^= 1;
  const badSource = run(m, { [source]: damaged });
  expect(badSource.code).toBe(1);
  expect(badSource.output).toContain("mismatch");
  const badPreview = run(m, { "document.md": "Changed preview" });
  expect(badPreview.code).toBe(1);
  expect(badPreview.output).toContain("content_id mismatch");
}, 60000);
