// Integration tests specifically for v2.0 manifest fields surviving a
// full JSZip-backed save/open roundtrip.
//
// The v1.1 integration test covers basic content + assets. This file
// covers every v2.0 addition — locales, variants, includes, profile,
// accessibility, derived_from, signatures, kernels, parent_versions,
// and the legacy-compat path for v1.1 manifests bumped to mdz_version 2.0.0.

import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import vectors from "../../spec/integrity-vectors.json";
import {
  MDZDocument,
  AnnotationType,
  MDZManifest,
  MDZ_VERSION,
  computeChecksum,
  sigChainPrevHashV2,
  type SignatureEntry,
} from "./mdz_format.js";

describe("v2.0 manifest roundtrip through MDZDocument.save/open", () => {
  it("preserves locales, variants, includes, profile, accessibility, derived_from across save+open", async () => {
    const doc = MDZDocument.create("v2.0 Roundtrip", { author: "Alice" });
    doc.setContent("# v2 doc\n\nBody.\n");

    const m = doc.manifest;
    m.addLocale({ tag: "en-US", entry_point: "document.md", title: "Hello" });
    m.addLocale({ tag: "ja-JP", entry_point: "locales/ja/document.md" });
    doc.setContentEntry("locales/ja/document.md", "# 日本語");
    doc.setContentEntry("variants/short/document.md", "# Summary");
    doc.setContentEntry("shared/legal.md", "Legal");
    const hash = await computeChecksum(new TextEncoder().encode("Legal"));
    m.addInclude({
      id: "legal",
      target: "shared/legal.md",
      content_hash: hash,
    });
    m.addVariant({
      id: "short",
      entry_point: "variants/short/document.md",
      audience: "executive-summary",
    });
    m.setProfile("https://mdz-format.org/profiles/api-reference/v1");
    m.setAccessibility({
      summary: "All video captioned.",
      features: ["captions", "long-description"],
      hazards: ["none"],
      api_compliance: ["WCAG-2.2-AA"],
    });
    m.addDerivedFrom({
      id: "urn:mdz:doc:upstream",
      version: "2.1.0",
      relation: "fork",
    });
    m.addKernel({
      id: "python3",
      language: "python",
      version: "3.11",
      requirements: ["numpy>=1.25"],
    });

    const buf = await doc.saveAsArrayBuffer();
    const reopened = await MDZDocument.open(buf);
    const rm = reopened.manifest.toObject();

    // mdz_version tagged 2.0.x
    expect(rm.mdz_version).toBe(MDZ_VERSION);

    // Locales
    expect(rm.content.locales?.default).toBe("en-US");
    expect(rm.content.locales?.available.map((l) => l.tag)).toEqual([
      "en-US",
      "ja-JP",
    ]);

    expect(reopened.getLocalizedContent(["JA-jp"])).toBe("# 日本語");
    expect(reopened.getLocalizedContent(["de"])).toBe(doc.content);
    expect(reopened.getVariantContent("short")).toBe("# Summary");

    // Includes
    expect(rm.content.includes).toHaveLength(1);
    expect(rm.content.includes?.[0].content_hash).toBe(hash);

    // Variants
    expect(rm.content.variants?.[0].audience).toBe("executive-summary");

    // Profile
    expect(rm.document.profile).toMatch(/api-reference/);

    // Accessibility
    expect(rm.document.accessibility?.features).toContain("captions");
    expect(rm.document.accessibility?.api_compliance).toEqual(["WCAG-2.2-AA"]);

    // Provenance
    expect(rm.document.derived_from?.[0].relation).toBe("fork");

    // Kernels
    expect(rm.interactivity?.kernels?.[0].requirements).toContain("numpy>=1.25");
  });

  it("preserves multi-signature chain through roundtrip", async () => {
    const doc = MDZDocument.create("Signed Doc");
    doc.setContent("# Signed\n\nContent.\n");
    doc.manifest.addSignature({
      role: "author",
      signer: { name: "Alice", did: "did:web:alice.example.com" },
      algorithm: "Ed25519",
      scope: "full-archive",
      signature: "c2lnLWE=",
    });
    const previous = doc.manifest.toObject().security!.signatures![0];
    const link = await sigChainPrevHashV2(previous);
    doc.manifest.addSignature({
      role: "reviewer",
      signer: { name: "Bob" },
      algorithm: "Ed25519",
      scope: "manifest-only",
      signature: "c2lnLWI=",
      prev_signature: link,
    });

    const buf = await doc.saveAsArrayBuffer();
    const reopened = await MDZDocument.open(buf);
    const sigs = reopened.manifest.toObject().security?.signatures;

    expect(sigs).toHaveLength(2);
    expect(sigs?.[0].signer.did).toBe("did:web:alice.example.com");
    expect(sigs?.[1].prev_signature).toBe(link);

    // Chain invariant still holds after reload
    expect(reopened.manifest.validate()).toEqual([]);
    await reopened.manifest.verifySignatureChain();
    const edited = reopened.clone();
    edited.appendContent("Changed");
    await expect(edited.save()).rejects.toThrow(/protected archive/);
    sigs![0].signer.did = "did:web:other.example";
    await expect(reopened.save()).rejects.toThrow(/prev_signature/);
  });

  it("preserves parent_versions multi-parent ancestry on version entries", async () => {
    const doc = MDZDocument.create("Forked Doc");
    doc.setContent("# v1\n");
    doc.createVersion("1.0.0", "Initial", { name: "Alice" });

    doc.setContent("# v2 (merge)\n");
    // Patch the public version record for the merge.
    doc.createVersion("2.0.0", "Merged fork", { name: "Alice" });
    const latest = doc.getVersionHistory().slice(-1)[0];
    latest.parent_versions = ["1.0.0", "fork-branch-1.5.0"];

    const reopened = await MDZDocument.open(await doc.saveAsArrayBuffer());
    const merged = reopened.getVersionHistory().find(v => v.version === "2.0.0");
    expect(merged?.parent_versions).toEqual(["1.0.0", "fork-branch-1.5.0"]);
  });

  it("loads a v1.1-shaped archive (no v2.0 fields) without error", async () => {
    // Build a manifest that has none of the v2.0 additions — exercising
    // the v1.1 → v2.0 loader compat path end-to-end through JSZip.
    const m = new MDZManifest({
      mdz_version: "2.0.0",
      document: {
        id: "33333333-3333-4333-8333-333333333333",
        title: "Legacy",
        created: "2025-06-01T00:00:00Z",
        modified: "2025-06-02T00:00:00Z",
        authors: [{ name: "Legacy" }],
      },
      content: { entry_point: "document.md", markdown_variant: "CommonMark" },
    });
    const doc = MDZDocument.create("placeholder");
    // Inject the legacy manifest into the doc
    (doc as unknown as { _manifest: MDZManifest })._manifest = m;
    doc.setContent("# Legacy\n");

    const buf = await doc.saveAsArrayBuffer();
    const reopened = await MDZDocument.open(buf);
    const rm = reopened.manifest.toObject();

    expect(rm.document.title).toBe("Legacy");
    // v2.0-only fields are absent, not fabricated
    expect(rm.content.locales).toBeUndefined();
    expect(rm.content.includes).toBeUndefined();
    expect(rm.document.accessibility).toBeUndefined();
    expect(rm.security?.signatures).toBeUndefined();
    // Validates clean
    expect(reopened.manifest.validate()).toEqual([]);
  });

  it("write → read of content-addressed asset path preserves hash link", async () => {
    // Per v2.0 §9, an asset may be addressed by its content hash. The
    // manifest asset entry can carry a content_hash; this must survive
    // the JSZip roundtrip.
    const doc = MDZDocument.create("CA Test");
    doc.setContent("# Has content_hash\n");

    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await doc.addImage(pngBytes, "fig.png", {
      altText: "A figure",
    });
    // Newly added assets use the v2 content_hash field.
    const asset = doc.manifest.getAssets().find((a) => a.path.endsWith("fig.png"))!;
    expect(asset.content_hash).toBe(await computeChecksum(pngBytes));
    expect(asset.checksum).toBeUndefined();

    const buf = await doc.saveAsArrayBuffer();
    const reopened = await MDZDocument.open(buf);
    const reopenedAsset = reopened.manifest
      .getAssets()
      .find((a) => a.path.endsWith("fig.png"));
    expect(reopenedAsset?.content_hash).toBe(asset.content_hash);
    reopened.getAsset(asset.path)![0] = 0;
    await expect(reopened.verifyIntegrity()).rejects.toThrow(/Hash mismatch/);
  });
});

describe("v2.0 wire conformance", () => {
  it.each(["sha256", "sha512", "blake3"])("refreshes a verified %s digest after editing", async algorithm => {
    const doc = MDZDocument.create("Edits");
    if (algorithm !== "sha256") {
      doc.manifest.toObject().document.content_id = await computeChecksum(new TextEncoder().encode(doc.content), algorithm);
    }
    await doc.save({ includeChecksums: true });
    doc.setContent("\uFEFF# Changed\r\n");
    const reopened = await MDZDocument.open(await doc.saveAsUint8Array({ includeChecksums: true }));
    await reopened.verifyIntegrity();
    reopened.appendContent("Résumé");
    const edited = await MDZDocument.open(await reopened.clone().saveAsUint8Array());
    expect(edited.content).toBe("\uFEFF# Changed\r\nRésumé");
    expect(edited.manifest.toObject().document.content_id)
      .toBe(await computeChecksum(new TextEncoder().encode(edited.content), algorithm));
    await edited.verifyIntegrity();
  });

  it("never repairs a mismatched source or caller-supplied digest on edit", async () => {
    const doc = MDZDocument.create("Original");
    const zip = await JSZip.loadAsync(await doc.saveAsUint8Array({ includeChecksums: true }));
    zip.file("document.md", "Tampered");
    const tampered = await MDZDocument.open(await zip.generateAsync({ type: "uint8array" }));
    tampered.appendContent(" and edited");
    await expect(tampered.save({ includeChecksums: true })).rejects.toThrow(/Hash mismatch/);

    doc.setContent("Edited");
    doc.manifest.toObject().document.content_id = "sha256:" + "0".repeat(64);
    await expect(doc.save()).rejects.toThrow(/Hash mismatch/);
  });

  it("does not refresh digests covered by detached signatures", async () => {
    const doc = MDZDocument.create("Signed");
    const zip = await JSZip.loadAsync(await doc.saveAsUint8Array({ includeChecksums: true }));
    zip.file("security/signatures.json", '{"signatures":[]}');
    const signed = await MDZDocument.open(await zip.generateAsync({ type: "uint8array" }));
    signed.setContent("Changed");
    await expect(signed.clone().save()).rejects.toThrow(/protected archive/);
  });

  it("checks the shared integrity vectors and preserves BOM and CRLF", async () => {
    const zip = new JSZip();
    zip.file("manifest.json", JSON.stringify(vectors.manifest, null, 2));
    for (const [path, body] of Object.entries(vectors.files)) zip.file(path, body);
    const doc = await MDZDocument.open(await zip.generateAsync({ type: "uint8array" }));
    expect(doc.content).toBe(vectors.files["document.md"]);
    await doc.verifyIntegrity();
    const again = await MDZDocument.open(await doc.saveAsUint8Array());
    await again.verifyIntegrity();
    doc.appendContent("Changed");
    await expect(doc.save()).rejects.toThrow(/protected archive/);
    expect(await sigChainPrevHashV2(vectors.previous_entry as SignatureEntry))
      .toBe(vectors.prev_signature);
    again.manifest.toObject().document.title = "Altered";
    await expect(again.verifyIntegrity()).rejects.toThrow(/manifest.json/);
  });

  it("emits local headers in §10.2 order without implicit directories", async () => {
    const doc = MDZDocument.create("Ordering");
    doc.manifest.entryPoint = "pages/main.md";
    doc.manifest.addLocale({ tag: "fr", entry_point: "locale/fr.md" });
    doc.manifest.addVariant({ id: "brief", entry_point: "brief.md" });
    doc.setContentEntry("brief.md", "Short");
    doc.setContentEntry("locale/fr.md", "Bonjour");
    doc.setContent("# Document");
    const media = await doc.addAssetFromData(new Uint8Array(5), "a.png");
    const styleZ = await doc.addAssetFromData(new Uint8Array(2), "z.css");
    const mediaTiny = await doc.addAssetFromData(new Uint8Array(2), "b.png");
    const styleA = await doc.addAssetFromData(new Uint8Array(2), "a.css");
    const data = await doc.addAssetFromData(new Uint8Array(9), "d.csv");
    doc.addAnnotation(AnnotationType.COMMENT, { name: "A" }, "Document", "note");
    const bytes = Buffer.from(await doc.saveAsUint8Array({ includeChecksums: true }));
    const names: string[] = [];
    for (let offset = 0; bytes.readUInt32LE(offset) === 0x04034b50;) {
      const start = offset + 30;
      const end = start + bytes.readUInt16LE(offset + 26);
      names.push(bytes.toString("utf8", start, end));
      offset = end + bytes.readUInt16LE(offset + 28) + bytes.readUInt32LE(offset + 18);
    }
    expect(names).toEqual(["manifest.json", "pages/main.md", "brief.md", "locale/fr.md",
      "styles/a.css", "styles/z.css", "annotations/annotations.json", data, mediaTiny, media]);
    expect([styleA, styleZ]).toEqual(["styles/a.css", "styles/z.css"]);
    expect(doc.manifest.toObject().document.content_id).toBe(await computeChecksum(new TextEncoder().encode(doc.content)));
  });

  it("refuses dangling or ambiguous alternate documents and invalid names", async () => {
    const doc = MDZDocument.create("Invalid");
    doc.manifest.addLocale({ tag: "es", entry_point: "es.md" });
    await expect(doc.save({ includeChecksums: true })).rejects.toThrow(/Missing entry_point/);
    expect(doc.manifest.toObject().document.content_id).toBeUndefined();
    doc.manifest.addLocale({ tag: "ES", entry_point: "document.md" });
    await expect(doc.save()).rejects.toThrow(/duplicate tag/);
    expect(() => doc.setContentEntry("../intro.md", "Bad")).toThrow(/Invalid/);
    const zip = new JSZip();
    zip.file("manifest.json", MDZDocument.create("Unsafe").manifest.toJSON());
    zip.file("../document.md", "Alias", { createFolders: false });
    await expect(MDZDocument.open(await zip.generateAsync({ type: "uint8array" })))
      .rejects.toThrow(/Unsafe ZIP path/);
  });

  it("keeps the inventory in sync on replacement and removal", async () => {
    const doc = MDZDocument.create("Changes");
    const path = await doc.addAssetFromData(new Uint8Array(3), "x.csv");
    await doc.addAssetFromData(new Uint8Array(4), "x.csv");
    expect(doc.manifest.getAssets()).toHaveLength(1);
    expect(doc.manifest.findAsset(path)?.size_bytes).toBe(4);
    expect(doc.removeAsset(path)).toBe(true);
    expect(doc.manifest.getAssets()).toHaveLength(0);
  });
});

it("uses BLAKE3 and SHA-512 over file bytes, including content-addressed aliases", async () => {
  const doc = MDZDocument.create("Hash algorithms");
  doc.setContent("");
  const blake3 = "blake3:af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262";
  doc.manifest.toObject().document.content_id = blake3;
  await doc.verifyIntegrity();
  expect(await computeChecksum(new Uint8Array(), "SHA-512")).toMatch(/^sha512:[a-f0-9]{128}$/);

  const zip = new JSZip();
  zip.file("manifest.json", doc.manifest.toJSON());
  zip.file("document.md", "");
  zip.file("assets/by-hash/blake3/" + blake3.split(":")[1], "mismatch");
  const invalid = await MDZDocument.open(await zip.generateAsync({ type: "uint8array" }));
  await expect(invalid.verifyIntegrity()).rejects.toThrow(/Hash mismatch/);
});

it("rejects duplicate JSON keys before verifying a manifest", () => {
  expect(() => MDZManifest.fromJSON(
    '{"mdz_version":"2.0.0","custom":{"key":"first","key":"second"}}'
  )).toThrow(/Duplicate manifest key/);
});

it("rejects duplicate ZIP members and preserves numeric first entry points", async () => {
  const doc = MDZDocument.create("Numeric");
  doc.manifest.entryPoint = "123";
  const numeric = await doc.saveAsUint8Array();
  expect(Buffer.from(numeric).toString("utf8", 30, 43)).toBe("manifest.json");
  expect((await MDZDocument.open(numeric)).content).toBe(doc.content);

  const zip = new JSZip();
  zip.file("manifest.json", doc.manifest.toJSON());
  zip.file("one", "first");
  zip.file("two", "second");
  const corrupt = Buffer.from(await zip.generateAsync({ type: "uint8array" }));
  // Rename the second entry in both the local and central directory records.
  for (const id of [0x04034b50, 0x02014b50]) {
    const marker = Buffer.alloc(4);
    marker.writeUInt32LE(id);
    const start = corrupt.lastIndexOf(marker) + (id === 0x04034b50 ? 30 : 46);
    expect(corrupt.toString("ascii", start, start + 3)).toBe("two");
    corrupt.write("one", start);
  }
  await expect(MDZDocument.open(corrupt)).rejects.toThrow(/Duplicate ZIP path/);
});
