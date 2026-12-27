//! # mdz — Rust bindings for the MDZ file format
//!
//! MDZ (Markdown Zipped Container) is a single-file format for executable
//! scientific papers. This crate provides a **read-side** implementation:
//! parse an `.mdz` archive, validate the manifest, extract
//! assets, and (with the `verify` feature) check content hashes and
//! signature-chain structure.
//!
//! ## Scope of the 0.1.0-alpha
//!
//! Ships:
//! - [`Archive::open`] — load a `.mdz` archive from bytes.
//! - [`Manifest`] — structural representation of `manifest.json` fields the
//!   Rust binding cares about (writer ergonomics are not on the roadmap).
//! - [`Archive::entry`] — read any archive-relative path as bytes.
//! - [`Archive::document_content`] — primary Markdown content for the active
//!   locale.
//! - [`Archive::verify_integrity`] — check `security.integrity.manifest_checksum`.
//! - [`Archive::verify_content_id`] — check `document.content_id` against the
//!   entry-point bytes.
//!
//! Does NOT ship:
//! - Actual Ed25519/RS256/ES256 signature verification (Phase 3.2 work,
//!   same caveat as the Node reference verifier).
//! - Writer API (the `mdz` CLI and `@mdz-format/viewer` remain the
//!   canonical authoring paths; Rust is read-first).
//! - Pyodide/WebAssembly cell execution (outside the format's scope).
//!
//! ## Why Rust?
//!
//! Target consumers:
//! 1. `tauri`-based desktop editors (MDZ as first-class file type).
//! 2. WASM viewer builds for embedding in non-JS hosts.
//! 3. Academic publishing backends written in Rust (e.g., Zenodo's
//!    ingest pipeline).
//!
//! The API is deliberately read-only and narrow; adding writer support
//! would double the surface area and duplicate logic already in the
//! TypeScript and Python references.
//!
//! ## Example
//!
//! ```no_run
//! use mdz::Archive;
//!
//! # fn main() -> Result<(), mdz::Error> {
//! let bytes = std::fs::read("paper.mdz")?;
//! let archive = Archive::open(&bytes)?;
//!
//! println!("Title:  {}", archive.manifest().document.title);
//! println!("Format: {} ({} entries)",
//!     archive.manifest().mdz_version,
//!     archive.entry_count());
//!
//! let markdown = archive.document_content(&[])?;
//! println!("{} chars of markdown", markdown.len());
//! # Ok(())
//! # }
//! ```

#![warn(missing_docs)]
#![deny(unsafe_code)]

use std::io::Cursor;

use serde::Deserialize;
#[cfg(feature = "verify")]
use sha2::Digest;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Error type for all MDZ archive operations.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    /// The archive could not be parsed as a ZIP file, or a required entry
    /// is missing. Pair kinds so callers can `match` on the cause instead
    /// of substring-matching the message.
    #[error("archive: {0}")]
    Archive(#[from] ArchiveError),

    /// `manifest.json` did not conform to the expected shape.
    #[error("manifest: {0}")]
    Manifest(String),

    /// A declared hash (content_id, manifest_checksum) did not match the
    /// actual file contents.
    #[error("integrity: {0}")]
    Integrity(#[from] IntegrityError),

    /// An archive entry had an unsafe path (`..`, absolute, drive letter,
    /// NUL byte). The whole archive is rejected, not silently stripped.
    #[error("path traversal attempt: {0}")]
    UnsafePath(String),

    /// A method was called whose implementation is gated behind a Cargo
    /// feature that the current build does not enable. Keeps the API
    /// surface stable across feature sets.
    #[error("feature `{feature}` disabled — cannot call `{method}`")]
    FeatureDisabled {
        /// The Cargo feature that would enable this method.
        feature: &'static str,
        /// The method the caller invoked.
        method: &'static str,
    },

    /// IO error (bubbling up from `std::io`).
    #[error(transparent)]
    Io(#[from] std::io::Error),

    /// JSON parse error (from `manifest.json` or `references.json`).
    #[error(transparent)]
    Json(#[from] serde_json::Error),

    /// ZIP decode error (from the `zip` crate).
    #[error(transparent)]
    Zip(#[from] zip::result::ZipError),
}

/// Structured detail for [`Error::Archive`] — lets callers react to
/// specific archive-level failures (e.g. retry on missing manifest,
/// reject hard on size-exceeded) without substring matching.
#[derive(Debug, thiserror::Error)]
pub enum ArchiveError {
    /// `manifest.json` is missing from the archive.
    #[error("missing manifest.json")]
    MissingManifest,
    /// The archive declares more than `MAX_ENTRY_COUNT` entries.
    #[error("archive has {got} entries, exceeds max {max}")]
    EntryCountExceeded {
        /// Observed count.
        got: usize,
        /// Compile-time cap.
        max: usize,
    },
    /// Inflated content exceeded `MAX_TOTAL_INFLATED_BYTES`.
    #[error("archive inflates past {max} bytes")]
    SizeExceeded {
        /// Compile-time cap.
        max: u64,
    },
    /// The named entry was not present in the archive.
    #[error("entry '{0}' not present in archive")]
    EntryNotFound(String),
    /// An entry expected to be UTF-8 text was not.
    #[error("entry '{path}' is not valid UTF-8: {detail}")]
    EntryNotUtf8 {
        /// Path of the offending entry.
        path: String,
        /// Detail from the underlying decode error.
        detail: String,
    },
}

/// Structured detail for [`Error::Integrity`].
#[derive(Debug, thiserror::Error)]
pub enum IntegrityError {
    /// A declared hash does not match the computed hash.
    #[error("{kind} mismatch: declared {declared}, computed {computed}")]
    Mismatch {
        /// Which hash (`"manifest_checksum"`, `"content_id"`, `"content_hash"`).
        kind: &'static str,
        /// Declared (truncated to 16 chars for readability).
        declared: String,
        /// Computed (truncated to 16 chars).
        computed: String,
    },
    /// A hash algorithm was declared that this crate does not implement.
    #[error("unsupported hash algorithm: {0}")]
    UnsupportedAlgorithm(String),
    /// The hash string was malformed (not `<algo>:<hex>`).
    #[error("malformed hash string: {0}")]
    MalformedHashString(String),
    /// Something required was missing (e.g. `content_id` when the caller
    /// invoked `verify_content_id`).
    #[error("required field missing: {0}")]
    Missing(&'static str),
    /// A signature-chain structural invariant failed.
    #[error("signature chain: {0}")]
    SignatureChain(String),
}

// ---------------------------------------------------------------------------
// Manifest types (a deliberate subset of the full schema)
// ---------------------------------------------------------------------------

/// Top-level manifest structure. Mirrors the JSON in `manifest.json`.
///
/// Only the fields this crate actually consumes are typed; the rest are
/// preserved in [`Manifest::extra`] for callers that need deeper access.
#[derive(Debug, Clone, Deserialize)]
pub struct Manifest {
    /// Spec version the archive declares (`"1.1.0"`, `"2.0.0"`, etc.).
    #[serde(alias = "mdx_version")]
    pub mdz_version: String,

    /// Document-level metadata.
    pub document: DocumentInfo,

    /// Content configuration (entry point, locales, variants).
    pub content: ContentConfig,

    /// Optional security block.
    pub security: Option<SecurityConfig>,

    /// Fields outside this crate's typed subset — preserved so callers can
    /// drill into e.g. `assets` or `interactivity.kernels` without the
    /// manifest types here needing a full spec mirror.
    #[serde(flatten)]
    pub extra: std::collections::BTreeMap<String, serde_json::Value>,
}

/// Document metadata (title, authors, license, etc.).
#[derive(Debug, Clone, Deserialize)]
pub struct DocumentInfo {
    /// Unique document identifier (UUID v4).
    pub id: String,
    /// Content-addressed hash of the entry-point bytes (`<algo>:<hex>`).
    #[serde(default)]
    pub content_id: Option<String>,
    /// Document title.
    pub title: String,
    /// Optional subtitle.
    #[serde(default)]
    pub subtitle: Option<String>,
    /// Primary language (BCP 47).
    #[serde(default)]
    pub language: Option<String>,
    /// ISO 8601 creation timestamp.
    pub created: String,
    /// ISO 8601 modification timestamp.
    pub modified: String,
    /// Declared license — SPDX identifier string OR a structured
    /// `{type, url}` object. Matches the spec's string-OR-object branch.
    #[serde(default)]
    pub license: Option<License>,
    /// Declared authors.
    #[serde(default)]
    pub authors: Vec<Author>,
}

/// License declaration — either a bare SPDX identifier string or a
/// structured `{type, url}` object. `#[serde(untagged)]` handles the
/// spec's string-OR-object branch at parse time, so callers can `match`
/// exhaustively instead of re-parsing a `serde_json::Value`.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum License {
    /// Bare SPDX identifier (e.g. `"MIT"`, `"Apache-2.0"`).
    Spdx(String),
    /// Structured license with type tag and optional URL.
    Structured {
        /// License type tag (SPDX or custom).
        #[serde(rename = "type")]
        kind: String,
        /// Optional URL to the full license text.
        #[serde(default)]
        url: Option<String>,
    },
}

/// Document author / signer identity.
#[derive(Debug, Clone, Deserialize)]
pub struct Author {
    /// Full name.
    pub name: String,
    /// Optional email.
    #[serde(default)]
    pub email: Option<String>,
    /// Optional URL.
    #[serde(default)]
    pub url: Option<String>,
    /// Optional W3C DID (v2.0 §16 — `did:web:...`).
    #[serde(default)]
    pub did: Option<String>,
    /// Optional role string.
    #[serde(default)]
    pub role: Option<String>,
    /// Optional organization / affiliation.
    #[serde(default)]
    pub organization: Option<String>,
}

/// Content configuration — entry point, locales, variants.
#[derive(Debug, Clone, Deserialize)]
pub struct ContentConfig {
    /// Archive-relative path to the primary Markdown file.
    pub entry_point: String,
    /// Optional multi-locale bundle.
    #[serde(default)]
    pub locales: Option<ContentLocales>,
    /// Alternate editions (v2.0 §17.3), independent of locale selection.
    #[serde(default)]
    pub variants: Vec<ContentVariant>,
}

/// A declared edition of the document.
#[derive(Debug, Clone, Deserialize)]
pub struct ContentVariant {
    /// Unique identifier within this archive.
    pub id: String,
    /// Archive-relative path to the Markdown for this edition.
    pub entry_point: String,
    /// Intended audience.
    pub audience: Option<String>,
    /// Display title.
    pub title: Option<String>,
    /// Longer description.
    pub description: Option<String>,
}

/// Multi-locale content bundle (v2.0 §8).
#[derive(Debug, Clone, Deserialize)]
pub struct ContentLocales {
    /// BCP 47 tag of the default locale.
    pub default: String,
    /// One entry per supported locale.
    pub available: Vec<LocaleAvailable>,
    /// Ordered fallback chain.
    #[serde(default)]
    pub fallback: Vec<String>,
}

/// A single locale entry.
#[derive(Debug, Clone, Deserialize)]
pub struct LocaleAvailable {
    /// BCP 47 tag.
    pub tag: String,
    /// Path to this locale's primary markdown file.
    pub entry_point: String,
    /// Localized title.
    #[serde(default)]
    pub title: Option<String>,
}

/// Security block — integrity + signatures.
#[derive(Debug, Clone, Deserialize)]
pub struct SecurityConfig {
    /// Integrity configuration.
    #[serde(default)]
    pub integrity: Option<IntegrityConfig>,
    /// Declared runtime permissions. These are metadata, not authorization.
    #[serde(default)]
    pub permissions: Option<serde_json::Map<String, serde_json::Value>>,
    /// Legacy v1.x single signature, retained as opaque metadata.
    #[serde(default)]
    pub signature: Option<serde_json::Value>,
    /// Multi-signature chain (v2.0 §16).
    #[serde(default)]
    pub signatures: Vec<SignatureEntry>,
}

/// Integrity hash over the manifest itself.
#[derive(Debug, Clone, Deserialize)]
pub struct IntegrityConfig {
    /// Optional algorithm name. If present, must match the digest prefix.
    pub algorithm: Option<String>,
    /// Hash of the manifest bytes in `<algo>:<hex>` form.
    #[serde(default)]
    pub manifest_checksum: Option<String>,
}

/// A single signature-chain entry.
#[derive(Debug, Clone, Deserialize)]
pub struct SignatureEntry {
    /// Role of this signer. Parsed at load time into the [`Role`] enum so
    /// callers can `match` instead of comparing strings.
    pub role: Role,
    /// Signer identity (name + optional DID).
    pub signer: SignerIdentity,
    /// Signature algorithm (Ed25519, RS256, ES256).
    pub algorithm: String,
    /// Declared scope of the signed material.
    #[serde(default)]
    pub scope: Option<String>,
    /// Canonical representation used by the signer.
    #[serde(default)]
    pub canonicalization: Option<String>,
    /// Optional certificate accompanying the signature.
    #[serde(default)]
    pub certificate: Option<String>,
    /// Base64 signature bytes.
    pub signature: String,
    /// ISO 8601 timestamp when signed (spec §16.2). Optional; the
    /// chain-hash-v2 input encodes a missing timestamp as the empty
    /// string so older fixtures without it still produce a deterministic
    /// chain anchor (just a weaker one — writers SHOULD set it).
    #[serde(default)]
    pub timestamp: Option<String>,
    /// Hash of the previous chain entry's signature (required on all but the first).
    #[serde(default)]
    pub prev_signature: Option<String>,
}

/// Signer role. The spec §16.2 defines five closed variants plus a
/// "custom URI" open class (for organizational / journal-specific
/// roles the core vocabulary doesn't cover). The enum parses any of
/// the five closed strings to a typed variant and preserves anything
/// else as `Custom(String)` — readers MUST be permissive about custom
/// forms per spec, so the enum is intentionally open.
///
/// Parse-time discipline catches typos of the five closed variants
/// (`"Author"`, `"reivewer"`, etc.) indirectly: any string that does
/// not case-sensitively match one of the five lands in `Custom`, so
/// a typo of "author" shows up as `Custom("Author")` — obvious at
/// match-site, not silently conflated with `Role::Author`.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(try_from = "String")]
pub enum Role {
    /// Manuscript author / co-author.
    Author,
    /// Peer reviewer.
    Reviewer,
    /// Journal editor / editorial board member.
    Editor,
    /// Publisher (journal, preprint server, institutional press).
    Publisher,
    /// Trusted-timestamp notary (e.g. `did:web:timestamp.example.com`).
    Notary,
    /// Custom role — any non-empty string that is not one of the five
    /// closed variants. Per spec §16.2 the expected form is a URI
    /// (e.g. `https://example.org/roles/copy-editor`) or the
    /// conventional `custom:<name>` shorthand; this binding accepts
    /// either and hands the raw string back to the caller to interpret.
    Custom(String),
}

impl std::convert::TryFrom<String> for Role {
    type Error = String;
    fn try_from(s: String) -> Result<Self, Self::Error> {
        match s.as_str() {
            "" => Err("signer role cannot be empty".into()),
            "author" => Ok(Role::Author),
            "reviewer" => Ok(Role::Reviewer),
            "editor" => Ok(Role::Editor),
            "publisher" => Ok(Role::Publisher),
            "notary" => Ok(Role::Notary),
            _ => Ok(Role::Custom(s)),
        }
    }
}

/// Identity of a signer.
#[derive(Debug, Clone, Deserialize)]
pub struct SignerIdentity {
    /// Display name.
    pub name: String,
    /// Optional DID (`did:web:...`, `did:key:...`).
    #[serde(default)]
    pub did: Option<String>,
}

// ---------------------------------------------------------------------------
// Archive — the main public type
// ---------------------------------------------------------------------------

/// Loaded MDZ archive. Constructed via [`Archive::open`].
///
/// Holds the inflated entry map + parsed manifest in memory. For archives
/// larger than ~500 MB inflated, this will exhaust memory on low-end
/// devices; streaming variants are Phase 4.4 work.
#[derive(Debug)]
pub struct Archive {
    manifest: Manifest,
    manifest_raw: Vec<u8>,
    entries: std::collections::BTreeMap<String, Vec<u8>>,
}

/// Conservative inflation ceiling — matches the TypeScript viewer's
/// `MAX_TOTAL_INFLATED_BYTES`. Archives larger than this are rejected to
/// prevent ZIP-bomb DoS in consumers that don't bound memory themselves.
pub const MAX_TOTAL_INFLATED_BYTES: u64 = 500 * 1024 * 1024; // 500 MB

/// Soft-warn threshold — matches the TypeScript viewer's
/// `WARN_INFLATED_BYTES`. Exposed so callers can emit their own warning
/// when inflation crosses this line (this crate does not take a logging
/// dependency; integrate with `tracing`/`log` on the caller side).
pub const WARN_INFLATED_BYTES: u64 = 50 * 1024 * 1024; // 50 MB

/// Max entries in an archive — prevents the "many tiny files" ZIP-bomb variant.
pub const MAX_ENTRY_COUNT: usize = 10_000;

impl Archive {
    /// Parse an MDZ archive from a byte buffer.
    ///
    /// Fails if:
    /// - The buffer is not a valid ZIP archive.
    /// - `manifest.json` is missing, unparseable, or missing required fields.
    /// - Any entry path contains `..`, is absolute, uses a drive letter, or
    ///   contains a NUL byte (rejects the whole archive rather than silently
    ///   strip — authors rarely intend malicious paths, and silent strip hides
    ///   the problem).
    /// - The archive inflates to more than [`MAX_TOTAL_INFLATED_BYTES`] or
    ///   more than [`MAX_ENTRY_COUNT`] entries.
    pub fn open(bytes: &[u8]) -> Result<Self, Error> {
        let mut zip = zip::ZipArchive::new(Cursor::new(bytes))?;

        if zip.len() > MAX_ENTRY_COUNT {
            return Err(ArchiveError::EntryCountExceeded {
                got: zip.len(),
                max: MAX_ENTRY_COUNT,
            }
            .into());
        }

        let mut entries = std::collections::BTreeMap::new();
        let mut names = std::collections::BTreeSet::new();
        let mut total_bytes: u64 = 0;

        for i in 0..zip.len() {
            let mut file = zip.by_index(i)?;
            // Directory headers are optional, but still have to use safe names.
            let raw_name = file.name()?.to_string();
            if !names.insert(raw_name.strip_suffix('/').unwrap_or(&raw_name).to_owned()) {
                return Err(Error::UnsafePath(raw_name));
            }
            if file.is_dir() {
                sanitize_archive_path(raw_name.strip_suffix('/').unwrap_or(&raw_name))
                    .ok_or_else(|| Error::UnsafePath(raw_name.clone()))?;
                continue;
            }
            let clean = sanitize_archive_path(&raw_name)
                .ok_or_else(|| Error::UnsafePath(raw_name.clone()))?;

            // `file.size()` is the declared uncompressed size from the ZIP central
            // directory — attacker-controlled metadata. A ZIP-bomb can declare
            // `size=1` and inflate to gigabytes. Measure the *actual* inflated
            // length by reading through a bounded adapter; reading `remaining+1`
            // lets us detect overrun via a single length check.
            use std::io::Read;
            let remaining = MAX_TOTAL_INFLATED_BYTES.saturating_sub(total_bytes);
            let budget = remaining.saturating_add(1);
            // Initial-allocation cap. The 1 MiB constant fits in usize on
            // every supported target (16-bit pointer targets are not
            // supported); on 32-bit targets the budget itself is u64 and
            // would truncate on cast, but the .min() bounds it well below
            // u32::MAX so the cast is lossless. The debug_assert! pins
            // that invariant — if a future MAX_TOTAL_INFLATED_BYTES bump
            // pushes the cap above u32::MAX, this fires under cargo test.
            let cap_u64 = budget.min(1024 * 1024);
            debug_assert!(
                cap_u64 <= usize::MAX as u64,
                "Vec::with_capacity initial-cap u64->usize cast would truncate (cap_u64={})",
                cap_u64
            );
            let mut buf = Vec::with_capacity(cap_u64 as usize);
            let read_bytes = (&mut file).take(budget).read_to_end(&mut buf)? as u64;
            if read_bytes > remaining {
                return Err(ArchiveError::SizeExceeded {
                    max: MAX_TOTAL_INFLATED_BYTES,
                }
                .into());
            }
            total_bytes = total_bytes.saturating_add(read_bytes);
            entries.insert(clean, buf);
        }

        // Manifest must be present.
        let manifest_raw = entries
            .get("manifest.json")
            .ok_or(ArchiveError::MissingManifest)?
            .clone();
        let manifest: Manifest = serde_json::from_slice(&manifest_raw)
            .map_err(|e| Error::Manifest(format!("manifest.json parse error: {}", e)))?;

        reject_duplicate_keys(&manifest_raw)?;
        let parts: Vec<_> = manifest.mdz_version.split('.').collect();
        if parts.len() != 3
            || !matches!(parts[0], "1" | "2")
            || (parts[0] == "2" && parts[1] != "0")
            || parts.iter().any(|part| {
                part.is_empty() || (part.len() > 1 && part.starts_with('0'))
                    || !part.bytes().all(|b| b.is_ascii_digit())
            })
        {
            return Err(Error::Manifest("invalid or unsupported mdz_version".into()));
        }

        // A bare file cannot simultaneously be an implicit parent directory.
        for name in entries.keys() {
            for (i, _) in name.match_indices('/') {
                if entries.contains_key(&name[..i]) {
                    return Err(Error::UnsafePath(name.clone()));
                }
            }
        }
        let content = &manifest.content;
        let mut paths = vec![&content.entry_point];
        if let Some(locales) = &content.locales {
            let mut tags = std::collections::BTreeSet::new();
            for locale in &locales.available {
                if !tags.insert(locale.tag.to_ascii_lowercase()) {
                    return Err(Error::Manifest("duplicate locale tag".into()));
                }
                paths.push(&locale.entry_point);
            }
        }
        let mut ids = std::collections::BTreeSet::new();
        for variant in &content.variants {
            if variant.id.is_empty() || !ids.insert(&variant.id) {
                return Err(Error::Manifest("invalid or duplicate variant ID".into()));
            }
            paths.push(&variant.entry_point);
        }
        for path in paths {
            if path == "manifest.json" || sanitize_archive_path(path).is_none() {
                return Err(Error::UnsafePath(path.clone()));
            }
            if !entries.contains_key(path) {
                return Err(ArchiveError::EntryNotFound(path.clone()).into());
            }
        }

        Ok(Archive {
            manifest,
            manifest_raw,
            entries,
        })
    }

    /// Access the parsed manifest.
    pub fn manifest(&self) -> &Manifest {
        &self.manifest
    }

    /// Original inflated manifest bytes, including unmodeled fields.
    /// Integrity checks parse these bytes before canonicalizing the manifest.
    pub fn manifest_bytes(&self) -> &[u8] {
        &self.manifest_raw
    }

    /// Number of entries in the archive (excluding directories).
    pub fn entry_count(&self) -> usize {
        self.entries.len()
    }

    /// Iterate archive entry paths in **stable lexicographic order**.
    ///
    /// Backed by a `BTreeMap`; ordering is guaranteed and matters for
    /// reproducible content-hashing (a reader building a merkle tree
    /// over entries gets the same root hash on every run).
    pub fn entry_paths(&self) -> impl Iterator<Item = &str> {
        self.entries.keys().map(|s| s.as_str())
    }

    /// Read an archive entry by path. Returns `None` for missing entries.
    pub fn entry(&self, path: &str) -> Option<&[u8]> {
        self.entries.get(path).map(|v| v.as_slice())
    }

    /// Return the primary Markdown content, resolving locales against a
    /// preference list (BCP 47 tags, most-preferred first).
    ///
    /// Fallback chain:
    /// 1. First preferred tag that matches `content.locales.available[].tag`.
    /// 2. First tag in `content.locales.fallback`.
    /// 3. `content.locales.default`.
    /// 4. Top-level `content.entry_point` (only when `locales` is absent —
    ///    if `locales` is declared but the `default` tag is not in
    ///    `available[]`, that's a manifest error and this method returns
    ///    [`ArchiveError::EntryNotFound`] rather than silently serving
    ///    the wrong language).
    pub fn document_content(&self, preferred: &[&str]) -> Result<String, Error> {
        self.markdown_at(self.resolve_entry_point(preferred)?)
    }

    /// Read a named edition declared by content.variants (§17.3).
    pub fn variant_content(&self, id: &str) -> Result<String, Error> {
        let variant = self.manifest.content.variants.iter()
            .find(|v| v.id == id)
            .ok_or_else(|| Error::Manifest(format!("unknown variant: {id}")))?;
        self.markdown_at(variant.entry_point.clone())
    }

    fn markdown_at(&self, entry_point: String) -> Result<String, Error> {
        let bytes = self
            .entries
            .get(&entry_point)
            .ok_or_else(|| ArchiveError::EntryNotFound(entry_point.clone()))?;
        String::from_utf8(bytes.clone()).map_err(|e| {
            Error::Archive(ArchiveError::EntryNotUtf8 {
                path: entry_point.clone(),
                detail: e.to_string(),
            })
        })
    }

    fn resolve_entry_point(&self, preferred: &[&str]) -> Result<String, Error> {
        let Some(locales) = &self.manifest.content.locales else {
            return Ok(self.manifest.content.entry_point.clone());
        };
        let find_tag = |tag: &str| {
            locales
                .available
                .iter()
                .find(|a| a.tag.eq_ignore_ascii_case(tag))
                .map(|a| a.entry_point.clone())
        };
        if let Some(ep) = preferred.iter().find_map(|p| find_tag(p)) {
            return Ok(ep);
        }
        if let Some(ep) = locales.fallback.iter().find_map(|f| find_tag(f)) {
            return Ok(ep);
        }
        find_tag(&locales.default).ok_or_else(|| {
            // `locales` was declared but the declared `default` tag is
            // missing from `available[]` — a manifest bug. Silently
            // falling through to `content.entry_point` here would risk
            // serving an unintended language (e.g. an English top-level
            // document to a Japanese-declared archive). Fail loud.
            Error::Manifest(format!(
                "content.locales.default '{}' not found in content.locales.available[]",
                locales.default
            ))
        })
    }

    /// Verify the declared hash of the JCS manifest, omitting only the
    /// manifest_checksum property. An absent checksum is a no-op.
    ///
    /// Builds without the `verify` feature return [`Error::FeatureDisabled`]
    /// at runtime rather than failing to compile — keeps the public API
    /// surface stable across feature sets.
    pub fn verify_integrity(&self) -> Result<(), Error> {
        #[cfg(not(feature = "verify"))]
        return Err(feature_disabled("verify_integrity"));
        #[cfg(feature = "verify")]
        {
            let Some(integrity) = self.manifest.security.as_ref().and_then(|s| s.integrity.as_ref()) else {
                return Ok(());
            };
            let Some(declared) = &integrity.manifest_checksum else {
                return Ok(());
            };
            if integrity.algorithm.as_deref().is_some_and(|algorithm| {
                declared.split_once(':').map(|(algo, _)| algo) != Some(algorithm)
            }) {
                return Err(IntegrityError::MalformedHashString(declared.clone()).into());
            }
            // Work from the original JSON to keep extensions and legacy keys.
            let mut json: serde_json::Value = serde_json::from_slice(&self.manifest_raw)
                .map_err(|e| Error::Manifest(e.to_string()))?;
            json["security"]["integrity"].as_object_mut()
                .ok_or_else(|| Error::Manifest("invalid security.integrity".into()))?
                .remove("manifest_checksum");
            let mut canonical = String::new();
            write_jcs(&json, &mut canonical);
            check_hash("manifest_checksum", declared, canonical.as_bytes())
        }
    }

    /// Verify `document.content_id` against the entry-point bytes.
    ///
    /// Returns [`Error::FeatureDisabled`] when built without `verify`.
    pub fn verify_content_id(&self) -> Result<(), Error> {
        #[cfg(not(feature = "verify"))]
        return Err(feature_disabled("verify_content_id"));
        #[cfg(feature = "verify")]
        {
            let Some(declared) = &self.manifest.document.content_id else {
                return Ok(());
            };
            let entry_point = &self.manifest.content.entry_point;
            let bytes = self
                .entries
                .get(entry_point)
                .ok_or_else(|| ArchiveError::EntryNotFound(entry_point.clone()))?;
            check_hash("content_id", declared, bytes)
        }
    }

    /// Check each declared asset hash, including localized and responsive
    /// alternatives. If both hash aliases occur they must agree.
    pub fn verify_asset_hashes(&self) -> Result<(), Error> {
        #[cfg(not(feature = "verify"))]
        return Err(feature_disabled("verify_asset_hashes"));
        #[cfg(feature = "verify")]
        {
            for (path, bytes) in &self.entries {
                if let Some(address) = path.strip_prefix("assets/by-hash/") {
                    let Some((algorithm, file)) = address.split_once('/') else {
                        return Err(Error::Manifest("invalid content-addressed path".into()));
                    };
                    if file.contains('/') || file.ends_with('.') {
                        return Err(Error::Manifest("invalid content-addressed path".into()));
                    }
                    let digest = file.split_once('.').map_or(file, |(hash, _)| hash);
                    check_hash("content_hash", &format!("{algorithm}:{digest}"), bytes)?;
                }
            }
            let Some(assets) = self.manifest.extra.get("assets") else {
                return Ok(());
            };
            let inventory = assets.as_object()
                .ok_or_else(|| Error::Manifest("invalid asset inventory".into()))?;
            for category in inventory.values() {
                let items = category.as_array()
                    .ok_or_else(|| Error::Manifest("invalid asset category".into()))?;
                for asset in items {
                    let alternatives = ["variants", "locales", "captions"].into_iter()
                        .filter_map(|k| asset[k].as_array())
                        .flatten();
                    for item in std::iter::once(asset).chain(alternatives) {
                        let path = item["path"].as_str()
                            .ok_or_else(|| Error::Manifest("invalid asset path".into()))?;
                        let bytes = self.entry(path)
                            .ok_or_else(|| ArchiveError::EntryNotFound(path.into()))?;
                        if let Some(size) = item.get("size_bytes") {
                            if size.as_u64() != Some(bytes.len() as u64) {
                                return Err(Error::Manifest(format!("size_bytes mismatch: {path}")));
                            }
                        }
                        if item.get("content_hash").is_some()
                            && item.get("checksum").is_some()
                            && item["content_hash"] != item["checksum"]
                        {
                            return Err(Error::Manifest(format!("conflicting hashes: {path}")));
                        }
                        if let Some(hash) = item.get("content_hash").or_else(|| item.get("checksum")) {
                            let declared = hash.as_str()
                                .ok_or_else(|| Error::Manifest("invalid asset hash".into()))?;
                            check_hash("content_hash", declared, bytes)?;
                        }
                    }
                }
            }
            Ok(())
        }
    }

    /// Check the structural integrity of the signature chain.
    ///
    /// Verify the domain-separated links from §16.3.1. This checks chain
    /// structure only. Signer identity and signature bytes require a verifier.
    ///
    /// Returns [`Error::FeatureDisabled`] when built without `verify`.
    pub fn verify_signature_chain(&self) -> Result<(), Error> {
        #[cfg(not(feature = "verify"))]
        return Err(feature_disabled("verify_signature_chain"));
        #[cfg(feature = "verify")]
        {
            let Some(security) = &self.manifest.security else {
                return Ok(());
            };
            let sigs = &security.signatures;
            if security.signature.is_some() && !sigs.is_empty() {
                return Err(IntegrityError::SignatureChain(
                    "security.signature and security.signatures are mutually exclusive".into(),
                ).into());
            }
            // Root signer (signatures[0]) MUST NOT carry prev_signature — it
            // is the chain anchor. A present value means corruption, a
            // mid-chain entry placed as root, or a re-rooting attack.
            if sigs.first().is_some_and(|s| s.prev_signature.is_some()) {
                return Err(IntegrityError::SignatureChain(
                    "signatures[0] must not have prev_signature (chain root)".into(),
                )
                .into());
            }
            for (i, entry) in sigs.iter().enumerate().skip(1) {
                // v2 chain construction (spec §16.3): domain-separated
                // canonical JSON of the prior entry's identifying fields.
                // Hashing only the opaque signature bytes (v1) was
                // graft-vulnerable — an attacker could lift entry[i-1]'s
                // signature off a different document and the chain would
                // still link. The Node verifier in
                // `cli/src/commands/verify.ts::sigChainPrevHashV2` is the
                // canonical reference; this mirror MUST stay in lockstep
                // with it.
                let expected = format!("sha256:{}", sig_chain_prev_hash_v2(&sigs[i - 1]));
                match &entry.prev_signature {
                    Some(ps) if ps == &expected => {}
                    Some(ps) => {
                        return Err(IntegrityError::SignatureChain(format!(
                            "signatures[{}].prev_signature '{}' does not match sha256 of signatures[{}]",
                            i, ps, i - 1
                        ))
                        .into())
                    }
                    None => {
                        return Err(IntegrityError::SignatureChain(format!(
                            "signatures[{}] missing prev_signature (breaks chain)",
                            i
                        ))
                        .into())
                    }
                }
            }
            Ok(())
        }
    }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/// Build the `FeatureDisabled` error for a `verify_*` method when the
/// `verify` cargo feature is off. Keeps the three no-feature stubs above
/// to a single line each instead of a 4-line struct literal.
#[cfg(not(feature = "verify"))]
fn feature_disabled(method: &'static str) -> Error {
    Error::FeatureDisabled {
        feature: "verify",
        method,
    }
}

/// serde_json already checked the JSON grammar, but flattening extensions
/// into a map would drop duplicate keys. Scan the original spelling of each
/// member name and compare the decoded strings, as required by §9.6.
fn reject_duplicate_keys(input: &[u8]) -> Result<(), Error> {
    let mut objects = Vec::new();
    let mut i = 0;
    while let Some(byte) = input.get(i) {
        match byte {
            b'{' => objects.push(std::collections::BTreeSet::new()),
            b'}' => {
                objects.pop();
            }
            b'"' => {
                let start = i;
                i += 1;
                while i < input.len() && input[i] != b'"' {
                    i += if input[i] == b'\\' { 2 } else { 1 };
                }
                let end = i;
                while input.get(i + 1).is_some_and(u8::is_ascii_whitespace) {
                    i += 1;
                }
                if input.get(i + 1) == Some(&b':') {
                    let key: String = serde_json::from_slice(&input[start..=end])
                        .map_err(|e| Error::Manifest(e.to_string()))?;
                    if objects.last_mut().is_some_and(|keys| !keys.insert(key)) {
                        return Err(Error::Manifest("duplicate JSON key".into()));
                    }
                }
            }
            _ => {}
        }
        i += 1;
    }
    Ok(())
}

/// §2.3 archive names are already canonical. Never alias a malformed name.
fn sanitize_archive_path(raw: &str) -> Option<String> {
    if raw.chars().count() > 255
        || raw.chars().any(char::is_control)
        || raw.contains(['\0', '\\', '<', '>', ':', '"', '|', '?', '*'])
        || raw.split('/').any(|part| part.is_empty() || part.ends_with([' ', '.']))
    {
        return None;
    }
    Some(raw.to_owned())
}

#[cfg(feature = "verify")]
fn parse_hash(declared: &str) -> Result<(String, String), Error> {
    let (algo, expected) = declared
        .split_once(':')
        .ok_or_else(|| IntegrityError::MalformedHashString(declared.to_string()))?;
    let length = match algo {
        "sha256" | "blake3" => 64,
        "sha512" => 128,
        _ => return Err(IntegrityError::UnsupportedAlgorithm(algo.into()).into()),
    };
    if expected.len() != length || !expected.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()) {
        return Err(IntegrityError::MalformedHashString(declared.into()).into());
    }
    Ok((algo.to_owned(), expected.to_owned()))
}

/// Parse `declared`, hash `bytes`, compare. Shared body of
/// `verify_integrity` / `verify_content_id`.
#[cfg(feature = "verify")]
fn check_hash(kind: &'static str, declared: &str, bytes: &[u8]) -> Result<(), Error> {
    let (algo, expected) = parse_hash(declared)?;
    let actual = hash_bytes(&algo, bytes)?;
    if actual == expected {
        return Ok(());
    }
    Err(IntegrityError::Mismatch {
        kind,
        declared: expected[..expected.len().min(16)].to_string(),
        computed: actual[..actual.len().min(16)].to_string(),
    }
    .into())
}

#[cfg(feature = "verify")]
fn hash_bytes(algo: &str, bytes: &[u8]) -> Result<String, Error> {
    match algo {
        "sha256" => Ok(sha256_hex(bytes)),
        "sha512" => {
            let mut hasher = sha2::Sha512::new();
            hasher.update(bytes);
            Ok(hex::encode(hasher.finalize()))
        }
        "blake3" => Ok(hex::encode(blake3::hash(bytes).as_bytes())),
        other => Err(IntegrityError::UnsupportedAlgorithm(other.to_string()).into()),
    }
}

#[cfg(feature = "verify")]
fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = sha2::Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

/// Compute the v2 sig-chain prev_signature hash input — the
/// domain-separated, canonically-encoded previous entry. Returns the
/// lowercase hex SHA-256 (without the `sha256:` prefix).
///
/// Mirrors `sigChainPrevHashV2` in `cli/src/commands/verify.ts`. The
/// canonical form is: `b"mdz-sig-chain-v2|" || canonical_json` where
/// `canonical_json` is `{"algorithm":"...","signature":"...","signer_did":"...","timestamp":"..."}`
/// with keys in lexicographic order, no whitespace, missing fields
/// encoded as the empty string. JCS's number / unicode rules do not
/// apply here because all four fields are plain strings.
///
/// Domain separation prevents the same bytes being usable as a
/// pre-image of an unrelated protocol step (or v1 chain entry) — that
/// graft-attack vector is what motivated this helper in the first
/// place.
#[cfg(feature = "verify")]
fn sig_chain_prev_hash_v2(prev: &SignatureEntry) -> String {
    let did = prev.signer.did.as_deref().unwrap_or("");
    let timestamp = prev.timestamp.as_deref().unwrap_or("");
    let fields = serde_json::json!({
        "algorithm": prev.algorithm,
        "signature": prev.signature,
        "signer_did": did,
        "timestamp": timestamp,
    });
    let mut input = String::from("mdz-sig-chain-v2|");
    write_jcs(&fields, &mut input);
    sha256_hex(input.as_bytes())
}

/// RFC 8785 §3.2. Serialize the original JSON tree, sorting property names by
/// UTF-16 code units. serde_json emits the required string escapes, including
/// the short backspace and form-feed escapes.
#[cfg(feature = "verify")]
fn write_jcs(value: &serde_json::Value, out: &mut String) {
    use serde_json::Value;
    match value {
        Value::Object(map) => {
            let mut fields: Vec<_> = map.iter().collect();
            fields.sort_unstable_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
            out.push('{');
            for (i, (key, field)) in fields.into_iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&serde_json::to_string(key).expect("JSON string"));
                out.push(':');
                write_jcs(field, out);
            }
            out.push('}');
        }
        Value::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_jcs(item, out);
            }
            out.push(']');
        }
        Value::Number(number) => {
            // JSON numbers use ECMAScript binary64 semantics. serde_json with
            // float_roundtrip preserves the shortest round-tripping digits.
            let n = number.as_f64().expect("finite JSON number");
            if n == 0.0 {
                out.push('0');
                return;
            }
            if n.is_sign_negative() {
                out.push('-');
            }
            let repr = serde_json::to_string(&n.abs()).expect("finite JSON number");
            if let Some((base, exponent)) = repr.split_once('e') {
                let exponent: i32 = exponent.parse().expect("decimal exponent");
                // ECMAScript uses decimal notation for [1e-6, 1e21).
                if (-6..21).contains(&exponent) {
                    let digits = base.replace('.', "");
                    let point = exponent + 1;
                    if point <= 0 {
                        out.push_str("0.");
                        out.push_str(&"0".repeat((-point) as usize));
                        out.push_str(&digits);
                    } else if point as usize >= digits.len() {
                        out.push_str(&digits);
                        out.push_str(&"0".repeat(point as usize - digits.len()));
                    } else {
                        let (integer, fraction) = digits.split_at(point as usize);
                        out.push_str(integer);
                        out.push('.');
                        out.push_str(fraction);
                    }
                } else {
                    out.push_str(&format!("{base}e{exponent:+}"));
                }
            } else {
                out.push_str(repr.strip_suffix(".0").unwrap_or(&repr));
            }
        }
        _ => out.push_str(&value.to_string()),
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_rejects_parent_traversal() {
        assert_eq!(sanitize_archive_path("../etc/passwd"), None);
        assert_eq!(sanitize_archive_path("a/../b"), None);
    }

    #[test]
    fn sanitize_rejects_absolute_paths() {
        assert_eq!(sanitize_archive_path("/etc/passwd"), None);
        assert_eq!(sanitize_archive_path("C:/Windows"), None);
        assert_eq!(sanitize_archive_path("C:\\Windows"), None);
    }

    #[test]
    fn sanitize_rejects_nul_bytes() {
        assert_eq!(sanitize_archive_path("a\0b"), None);
    }

    #[test]
    fn sanitize_preserves_legitimate_paths() {
        assert_eq!(
            sanitize_archive_path("assets/images/fig.png").as_deref(),
            Some("assets/images/fig.png")
        );
    }

    #[test]
    fn reject_noncanonical_names() {
        for name in ["assets\\images\\fig.png", "a/./x", "a//x", "a/b.", "x /z", "x:y", "?.md"] {
            assert_eq!(sanitize_archive_path(name), None);
        }
        assert!(sanitize_archive_path(&"語".repeat(255)).is_some());
        assert!(sanitize_archive_path(&"語".repeat(256)).is_none());
    }

    #[cfg(feature = "verify")]
    #[test]
    fn parse_hash_checks_width_and_hex() {
        let digest = "a".repeat(64);
        assert_eq!(parse_hash(&format!("sha256:{digest}")).unwrap(), ("sha256".into(), digest));
        for invalid in ["sha256:abc", "sha256:aaaaaaaaaaaaaaa😀", "sha512:123"] {
            assert!(parse_hash(invalid).is_err());
        }
    }

    #[cfg(feature = "verify")]
    #[test]
    fn canonical_json_rfc8785() {
        let input = r#"{"דּ":"\u0008\u000c","😀":[333333333.33333329,1E30,4.50,2e-3,1e-27,0.000001,1e-7,1e20,1e21,-0.0,5e-324]}"#;
        let expected = r#"{"😀":[333333333.3333333,1e+30,4.5,0.002,1e-27,0.000001,1e-7,100000000000000000000,1e+21,0,5e-324],"דּ":"\b\f"}"#;
        let mut serialized = String::new();
        write_jcs(&serde_json::from_str(input).unwrap(), &mut serialized);
        assert_eq!(serialized, expected);
    }

    #[cfg(feature = "verify")]
    #[test]
    fn parse_hash_rejects_missing_separator() {
        assert!(parse_hash("sha256abc").is_err());
    }

    #[cfg(feature = "verify")]
    #[test]
    fn hash_sha256_matches_known_vector() {
        // Known test vector: sha256("abc") = ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
        let out = hash_bytes("sha256", b"abc").unwrap();
        assert_eq!(
            out,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
