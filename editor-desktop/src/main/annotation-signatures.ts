/** Detached JWS profile in spec/annotations.md. Keys never leave the main process. */
import { createHash, createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "node:crypto";
import { zipSync } from "fflate";
import { ArchiveSaveError, assertEditable, type OpenedArchive } from "./archive-io.js";

const indexPath = "security/signatures.json";
const typ = "mdz-annotation+jws";

export function privateKey(pem: Buffer): KeyObject {
  try {
    const key = createPrivateKey(pem);
    if (key.asymmetricKeyType === "ed25519") return key;
  } catch {
    // Never include file contents or OpenSSL details in renderer errors.
  } finally {
    pem.fill(0);
  }
  throw new ArchiveSaveError("Select an unencrypted Ed25519 private key in PEM format.");
}

function input(header: string, bytes: Uint8Array) {
  return Buffer.from(header + "." + Buffer.from(bytes).toString("base64url"), "ascii");
}

const decisions = new Set(["review-accept", "review-reject", "review-request-changes"]);

export function decisionRequested(json: string): boolean {
  return decisions.has(JSON.parse(json)?.motivation);
}

// RFC 7638 / RFC 9278. This identifies a public key, not a human or an editorial office.
function creatorId(key: KeyObject) {
  const { crv, kty, x } = key.export({ format: "jwk" });
  const digest = createHash("sha256").update(JSON.stringify({ crv, kty, x })).digest("base64url");
  return "urn:ietf:params:oauth:jwk-thumbprint:sha-256:" + digest;
}

export function revision(opened: OpenedArchive) {
  const source = (opened.manifest.content as { entry_point?: string })?.entry_point ?? "document.md";
  const raw = opened.entries.get("manifest.json");
  const content = opened.entries.get(source);
  if (!raw || !content) throw new ArchiveSaveError("Missing manifest or manuscript.");
  // Each SHA-256 is fixed-width. Cover the original bytes, including line endings.
  return createHash("sha256").update(raw).digest("hex") + "." +
    createHash("sha256").update(content).digest("hex");
}

/** Verify with an independently supplied public key. Embedded keys establish no identity. */
export function verifyAnnotation(jws: string, opened: OpenedArchive, path: string, key: KeyObject): boolean {
  try {
    const bytes = opened.entries.get(path);
    const documentId = (opened.manifest.document as {id?: string})?.id;
    if (!bytes || !documentId) return false;
    const annotation = JSON.parse(new TextDecoder().decode(bytes));
    if (annotation.id !== path || annotation.creator?.id !== creatorId(key)) return false;
    if (key.type !== "public" || key.asymmetricKeyType !== "ed25519") return false;
    const parts = jws.split(".");
    if (parts.length !== 3 || parts[1] !== "") return false;
    const [header, , signature] = parts;
    const decoded = Buffer.from(header, "base64url");
    const sig = Buffer.from(signature, "base64url");
    if (sig.toString("base64url") !== signature || decoded.toString("base64url") !== header) return false;
    const h = JSON.parse(decoded.toString("utf8"));
    return h.revision === revision(opened) && h.typ === typ && h.alg === "EdDSA" && h.path === path && h.document === documentId &&
      !("crit" in h) && !("b64" in h) && h.jwk.kty === "OKP" && h.jwk.crv === "Ed25519" &&
      h.jwk.x === key.export({ format: "jwk" }).x && !("d" in h.jwk) &&
      verify(null, input(header, bytes), key, sig);
  } catch {
    return false;
  }
}

/** Append without reserializing the existing manifest, annotations or manuscript. */
export function appendAnnotation(opened: OpenedArchive, path: string, json: string, key?: KeyObject) {
  assertEditable(opened);
  const entries = new Map(opened.entries);
  if (!/^annotations\/[\w-]+\.json$/.test(path) || entries.has(path)) {
    throw new ArchiveSaveError("Unsafe or duplicate annotation path.");
  }
  const annotation = JSON.parse(json);
  if (annotation.id !== path || annotation.type !== "Annotation") {
    throw new ArchiveSaveError("Expected a new annotation matching its archive path.");
  }
  const source = (opened.manifest.content as { entry_point?: string })?.entry_point ?? "document.md";
  if (decisions.has(annotation.motivation)) {
    if (annotation.role !== "editor" || annotation.target?.source !== source ||
        Object.keys(annotation.target).length !== 1 || !key) {
      throw new ArchiveSaveError("Decisions require an editor, the manuscript target and an Ed25519 key.");
    }
  } else if (annotation.motivation === "commenting") {
    const quote = annotation.target?.selector;
    const body = annotation.body;
    if (body?.type !== "TextualBody" || body.format !== "text/plain" ||
        typeof body.value !== "string" || !body.value.trim()) {
      throw new ArchiveSaveError("A selection comment requires a plain text message.");
    }
    // CodeMirror represents all manuscript line endings as LF.
    if (annotation.target?.source !== source || quote?.type !== "TextQuoteSelector" ||
        typeof quote.exact !== "string" || !quote.exact.trim() ||
        (quote.prefix !== undefined && typeof quote.prefix !== "string") ||
        (quote.suffix !== undefined && typeof quote.suffix !== "string") ||
        !opened.content.replace(/\r\n?/g, "\n").includes((quote.prefix ?? "") + quote.exact + (quote.suffix ?? ""))) {
      throw new ArchiveSaveError("Select text from the saved manuscript before commenting.");
    }
  } else if (annotation.motivation !== "replying") {
    throw new ArchiveSaveError("Expected a new reply, selection comment or editorial decision.");
  }
  let bytes = Buffer.from(json, "utf8");
  if (key) {
    const documentId = (opened.manifest.document as { id?: string })?.id;
    if (!documentId || typeof documentId !== "string") throw new ArchiveSaveError("Missing document ID.");
    const existing = entries.get(indexPath);
    const index = existing ? JSON.parse(new TextDecoder().decode(existing)) : { signatures: [] };
    if (!Array.isArray(index?.signatures)) throw new ArchiveSaveError("Unsupported signature index.");
    if (key.type !== "private" || key.asymmetricKeyType !== "ed25519") {
      throw new ArchiveSaveError("Expected an Ed25519 private key.");
    }
    const publicKey = createPublicKey(key);
    annotation.creator = { id: creatorId(publicKey) };
    bytes = Buffer.from(JSON.stringify(annotation, null, 2));
    entries.set(path, bytes);
    const header = Buffer.from(JSON.stringify({
      alg: "EdDSA", typ, document: documentId, revision: revision(opened), path, jwk: publicKey.export({format: "jwk"}),
    })).toString("base64url");
    const jws = header + ".." + sign(null, input(header, bytes), key).toString("base64url");
    if (!verifyAnnotation(jws, { ...opened, entries }, path, publicKey)) {
      throw new ArchiveSaveError("Signature verification failed.");
    }
    index.signatures.push({ path, jws });
    entries.set(indexPath, Buffer.from(JSON.stringify(index, null, 2)));
  }
  entries.set(path, bytes);
  return { zip: zipSync(Object.fromEntries(entries)), annotationJson: bytes.toString("utf8") };
}
