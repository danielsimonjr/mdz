/**
 * MDZ Format Reference Implementation (TypeScript)
 * =================================================
 *
 * A TypeScript library for creating, reading, and manipulating MDZ
 * (Markdown Zipped Container) files.
 *
 * This implementation provides:
 * - MDZDocument: Main class for working with MDZ files
 * - MDZManifest: Manifest creation and validation
 * - Full type definitions for the MDZ format
 * - Browser and Node.js compatibility via JSZip
 *
 * @example
 * ```typescript
 * // Create a new MDZ document
 * const doc = MDZDocument.create("My Document", { author: "Author Name" });
 * doc.setContent("# Hello World\n\nThis is my document.");
 * await doc.addImage(imageData, "figure.png", { altText: "Description" });
 * const blob = await doc.save();  // Returns a Blob
 *
 * // Read an existing MDZ document
 * const doc = await MDZDocument.open(arrayBuffer);
 * console.log(doc.title);
 * console.log(doc.getContent());
 * ```
 *
 * @packageDocumentation
 */

import { manifestErrors } from "@mdz-format/validation";
import {
  archiveErrors, assetFiles, byHashDigest, contentFiles, digestHex, orderedMembers,
  manifestChecksumBytes, parseManifest, validArchivePath,
} from "@mdz-format/validation/archive";
import JSZip from "jszip";

// ============================================================================
// Constants
// ============================================================================

/** Current MDZ specification version */
export const MDZ_VERSION = "2.0.0";

/** MIME type for MDZ container files */
export const MDZ_MIME_TYPE = "application/vnd.mdz-container+zip";

/** Default file extension */
export const MDZ_EXTENSION = ".mdz";

// ============================================================================
// Enumerations
// ============================================================================

/**
 * Categories of assets that can be embedded in MDZ documents.
 * Assets are organized by type within the archive structure.
 */
export enum AssetCategory {
  /** Raster and vector images (PNG, JPG, SVG, WebP, etc.) */
  IMAGES = "images",
  /** Video content (MP4, WebM, etc.) */
  VIDEO = "video",
  /** Audio content (MP3, WAV, FLAC, etc.) */
  AUDIO = "audio",
  /** 3D model files (glTF, GLB, STL, OBJ, etc.) */
  MODELS = "models",
  /** Embedded documents (PDF, HTML) */
  DOCUMENTS = "documents",
  /** Structured data files (CSV, JSON, Parquet, etc.) */
  DATA = "data",
  /** Custom CSS stylesheets */
  STYLES = "styles",
  /** JavaScript for interactivity (sandboxed) */
  SCRIPTS = "scripts",
  /** Embedded fonts (WOFF2, WOFF, TTF, etc.) */
  FONTS = "fonts",
  /** Uncategorized assets */
  OTHER = "other",
}

/**
 * Types of annotations supported by the MDZ format.
 * Based on W3C Web Annotation Data Model motivations.
 */
export enum AnnotationType {
  /** General discussion comment */
  COMMENT = "commenting",
  /** Highlighted text without comment */
  HIGHLIGHT = "highlighting",
  /** Proposed edit or change */
  SUGGESTION = "editing",
  /** Request for clarification */
  QUESTION = "questioning",
  /** Personal marker/bookmark */
  BOOKMARK = "bookmarking",
}

/**
 * Status values for annotations.
 */
export enum AnnotationStatus {
  OPEN = "open",
  RESOLVED = "resolved",
  WONTFIX = "wontfix",
  PENDING = "pending",
  ACCEPTED = "accepted",
  REJECTED = "rejected",
  ANSWERED = "answered",
  ACTIVE = "active",
  ARCHIVED = "archived",
}

/**
 * Types of version snapshots.
 */
export enum SnapshotType {
  /** Complete copy of document and manifest */
  FULL = "full",
  /** Unified diff from base version */
  DIFF = "diff",
  /** Pointer to external VCS */
  REFERENCE = "reference",
}

// ============================================================================
// Extension to Category Mapping
// ============================================================================

/**
 * Maps file extensions to their corresponding asset categories.
 * Used for automatic categorization when adding assets.
 */
export const EXTENSION_TO_CATEGORY: Record<string, AssetCategory> = {
  // Images
  ".png": AssetCategory.IMAGES,
  ".jpg": AssetCategory.IMAGES,
  ".jpeg": AssetCategory.IMAGES,
  ".gif": AssetCategory.IMAGES,
  ".webp": AssetCategory.IMAGES,
  ".svg": AssetCategory.IMAGES,
  ".avif": AssetCategory.IMAGES,
  ".ico": AssetCategory.IMAGES,
  ".bmp": AssetCategory.IMAGES,
  // Video
  ".mp4": AssetCategory.VIDEO,
  ".webm": AssetCategory.VIDEO,
  ".ogg": AssetCategory.VIDEO,
  ".ogv": AssetCategory.VIDEO,
  ".mov": AssetCategory.VIDEO,
  ".avi": AssetCategory.VIDEO,
  ".mkv": AssetCategory.VIDEO,
  // Video captions
  ".vtt": AssetCategory.VIDEO,
  ".srt": AssetCategory.VIDEO,
  // Audio
  ".mp3": AssetCategory.AUDIO,
  ".wav": AssetCategory.AUDIO,
  ".flac": AssetCategory.AUDIO,
  ".oga": AssetCategory.AUDIO,
  ".m4a": AssetCategory.AUDIO,
  ".aac": AssetCategory.AUDIO,
  ".opus": AssetCategory.AUDIO,
  // 3D Models
  ".gltf": AssetCategory.MODELS,
  ".glb": AssetCategory.MODELS,
  ".stl": AssetCategory.MODELS,
  ".obj": AssetCategory.MODELS,
  ".fbx": AssetCategory.MODELS,
  ".usdz": AssetCategory.MODELS,
  ".dae": AssetCategory.MODELS,
  ".3ds": AssetCategory.MODELS,
  // Documents
  ".pdf": AssetCategory.DOCUMENTS,
  ".html": AssetCategory.DOCUMENTS,
  ".htm": AssetCategory.DOCUMENTS,
  // Data
  ".csv": AssetCategory.DATA,
  ".json": AssetCategory.DATA,
  ".tsv": AssetCategory.DATA,
  ".parquet": AssetCategory.DATA,
  ".xlsx": AssetCategory.DATA,
  ".xls": AssetCategory.DATA,
  ".xml": AssetCategory.DATA,
  ".yaml": AssetCategory.DATA,
  ".yml": AssetCategory.DATA,
  ".toml": AssetCategory.DATA,
  // Styles
  ".css": AssetCategory.STYLES,
  ".scss": AssetCategory.STYLES,
  ".less": AssetCategory.STYLES,
  // Scripts
  ".js": AssetCategory.SCRIPTS,
  ".mjs": AssetCategory.SCRIPTS,
  ".ts": AssetCategory.SCRIPTS,
  // Fonts
  ".woff2": AssetCategory.FONTS,
  ".woff": AssetCategory.FONTS,
  ".ttf": AssetCategory.FONTS,
  ".otf": AssetCategory.FONTS,
  ".eot": AssetCategory.FONTS,
};

/**
 * Common MIME types for various file extensions.
 */
export const EXTENSION_TO_MIME: Record<string, string> = {
  // Images
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".bmp": "image/bmp",
  // Video
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".ogg": "video/ogg",
  ".ogv": "video/ogg",
  ".mov": "video/quicktime",
  ".avi": "video/x-msvideo",
  ".mkv": "video/x-matroska",
  ".vtt": "text/vtt",
  ".srt": "text/plain",
  // Audio
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".flac": "audio/flac",
  ".oga": "audio/ogg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".opus": "audio/opus",
  // 3D Models
  ".gltf": "model/gltf+json",
  ".glb": "model/gltf-binary",
  ".stl": "model/stl",
  ".obj": "model/obj",
  ".usdz": "model/vnd.usdz+zip",
  // Documents
  ".pdf": "application/pdf",
  ".html": "text/html",
  ".htm": "text/html",
  // Data
  ".csv": "text/csv",
  ".json": "application/json",
  ".tsv": "text/tab-separated-values",
  ".parquet": "application/vnd.apache.parquet",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".xls": "application/vnd.ms-excel",
  ".xml": "application/xml",
  ".yaml": "application/x-yaml",
  ".yml": "application/x-yaml",
  ".toml": "application/toml",
  // Styles
  ".css": "text/css",
  // Scripts
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".ts": "text/typescript",
  // Fonts
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  // Default
  ".txt": "text/plain",
  ".md": "text/markdown",
  // MDZ container
  ".mdz": MDZ_MIME_TYPE,
};

// ============================================================================
// Type Definitions - Author and Contributors
// ============================================================================

/**
 * Represents a document author or contributor.
 */
export interface Author {
  /** Full name of the author */
  name: string;
  /** Email address (optional) */
  email?: string;
  /** Personal or professional URL (optional) */
  url?: string;
  /** Role in the document (e.g., "author", "editor", "reviewer") */
  role?: string;
  /** Organization or company affiliation (optional) */
  organization?: string;
}

/**
 * Options for creating an Author object.
 */
export interface AuthorOptions {
  email?: string;
  url?: string;
  role?: string;
  organization?: string;
}

// ============================================================================
// Type Definitions - Assets
// ============================================================================

/**
 * Base metadata common to all asset types.
 */
export interface BaseAssetMetadata {
  /** Path within the archive (e.g., "assets/images/figure-01.png") */
  path: string;
  /** MIME type of the asset */
  mime_type: string;
  /** File size in bytes */
  size_bytes: number;
  /**
   * Checksum for integrity verification (format: "algorithm:hex").
   *
   * @deprecated v2.0 — use `content_hash`. The `checksum` field is retained
   *   so v1.x archives continue to parse, but readers SHOULD prefer
   *   `content_hash` when both are present. Scheduled for removal in v3.0;
   *   writers targeting v2.0+ MUST emit `content_hash` instead. See
   *   `docs/decisions/content-addressing-evolution.md` Q3.
   */
  checksum?: string;
  /** Human-readable description */
  description?: string;
  /** Attribution or credit information */
  credit?: string;

  // --------------------------------------------------------------------------
  // v2.0 additions — all OPTIONAL, available on every asset type
  // --------------------------------------------------------------------------

  /** Content hash (v2.0 §9.3). Same format as `checksum`; supersedes it. */
  content_hash?: string;
  /** Per-asset accessibility metadata (v2.0 §14.3) */
  accessibility?: AssetAccessibility;
  /** Resolution/format alternatives for responsive delivery (v2.0 §17.2) */
  variants?: AssetVariant[];
  /** Per-locale alternatives for this asset (v2.0 §8.3) */
  locales?: AssetLocaleAlternative[];
}

/**
 * Metadata specific to image assets.
 */
export interface ImageAssetMetadata extends BaseAssetMetadata {
  /** Image width in pixels */
  width?: number;
  /** Image height in pixels */
  height?: number;
  /** Alt text for accessibility */
  alt_text?: string;
  /** Figure title or caption */
  title?: string;
}

/**
 * Caption/subtitle track information for video.
 */
export interface CaptionTrack {
  /** Path to the caption file (e.g., VTT) */
  path: string;
  /** BCP 47 language tag */
  language: string;
  /** Human-readable label */
  label: string;
  /** Track kind: "subtitles", "captions", "descriptions" */
  kind: "subtitles" | "captions" | "descriptions";
  /** Whether this is the default track */
  default?: boolean;
}

/**
 * Audio track information for video.
 */
export interface AudioTrack {
  /** BCP 47 language tag */
  language: string;
  /** Human-readable label */
  label: string;
  /** Whether this is the default track */
  default?: boolean;
}

/**
 * Metadata specific to video assets.
 */
export interface VideoAssetMetadata extends BaseAssetMetadata {
  /** Video width in pixels */
  width?: number;
  /** Video height in pixels */
  height?: number;
  /** Duration in seconds */
  duration_seconds?: number;
  /** Frame rate (e.g., 30, 60) */
  frame_rate?: number;
  /** Video codec (e.g., "H.264", "VP9") */
  codec?: string;
  /** Path to poster/thumbnail image */
  poster?: string;
  /** Caption tracks */
  captions?: CaptionTrack[];
  /** Audio tracks */
  audio_tracks?: AudioTrack[];
}

/**
 * Metadata specific to audio assets.
 */
export interface AudioAssetMetadata extends BaseAssetMetadata {
  /** Duration in seconds */
  duration_seconds?: number;
  /** Sample rate in Hz */
  sample_rate?: number;
  /** Number of audio channels */
  channels?: number;
  /** Bit rate in bits per second */
  bit_rate?: number;
  /** Path to transcript file */
  transcript?: string;
}

/**
 * Metadata specific to 3D model assets.
 */
export interface ModelAssetMetadata extends BaseAssetMetadata {
  /** Model format version (e.g., "2.0" for glTF) */
  format_version?: string;
  /** Path to static preview image */
  preview?: string;
  /** Paths to binary buffer files (for glTF) */
  binary_buffers?: string[];
  /** Paths to texture files */
  textures?: string[];
  /** Whether the model contains animations */
  animations?: boolean;
  /** Vertex count */
  vertex_count?: number;
  /** Triangle/face count */
  triangle_count?: number;
}

/**
 * Metadata specific to document assets (PDFs, etc.).
 */
export interface DocumentAssetMetadata extends BaseAssetMetadata {
  /** Number of pages */
  pages?: number;
  /** Document title */
  title?: string;
  /** PDF version (for PDFs) */
  pdf_version?: string;
}

/**
 * Metadata specific to data assets (CSV, JSON, etc.).
 */
export interface DataAssetMetadata extends BaseAssetMetadata {
  /** Number of data rows */
  rows?: number;
  /** Number of columns */
  columns?: number;
  /** Field delimiter (for CSV/TSV) */
  delimiter?: string;
  /** Whether the file has a header row */
  has_header?: boolean;
  /** Character encoding */
  encoding?: string;
  /** Path to JSON schema file */
  schema_ref?: string;
}

/**
 * Metadata specific to font assets.
 */
export interface FontAssetMetadata extends BaseAssetMetadata {
  /** Font family name */
  family?: string;
  /** Font weight (100-900) */
  weight?: number;
  /** Font style: "normal", "italic", "oblique" */
  style?: "normal" | "italic" | "oblique";
}

/**
 * Union type for all asset metadata types.
 */
export type AssetMetadata =
  | ImageAssetMetadata
  | VideoAssetMetadata
  | AudioAssetMetadata
  | ModelAssetMetadata
  | DocumentAssetMetadata
  | DataAssetMetadata
  | FontAssetMetadata
  | BaseAssetMetadata;

/**
 * Options for adding an asset to a document.
 */
export interface AddAssetOptions {
  /** Custom target filename (defaults to source filename) */
  targetName?: string;
  /** Alt text for images */
  altText?: string;
  /** Title or caption */
  title?: string;
  /** Credit/attribution */
  credit?: string;
  /** Description */
  description?: string;
  /** Force a specific category */
  category?: AssetCategory;
  /** Additional metadata fields */
  [key: string]: unknown;
}

// ============================================================================
// Type Definitions - Version History
// ============================================================================

/**
 * Snapshot information for a version.
 */
export interface VersionSnapshot {
  /** Type of snapshot */
  type: SnapshotType;
  /** Path to the snapshot file */
  path: string;
  /** Path to manifest snapshot (for full snapshots) */
  manifest_path?: string;
  /** Base version for diff snapshots */
  base_version?: string;
}

/**
 * Change summary for a version.
 */
export interface VersionChanges {
  /** Human-readable summary */
  summary?: string;
  /** List of added file paths */
  added?: string[];
  /** List of modified file paths */
  modified?: string[];
  /** List of removed file paths */
  removed?: string[];
}

/**
 * Represents a version entry in the document history.
 */
export interface VersionEntry {
  /** Version string (SemVer recommended) */
  version: string;
  /** ISO 8601 timestamp */
  timestamp: string;
  /** Author of this version */
  author: Author;
  /** Version message/description */
  message: string;
  /** Snapshot information */
  snapshot?: VersionSnapshot;
  /**
   * Parent version (null for initial). For merges, prefer
   * `parent_versions` — this field holds the "primary" parent when
   * the version has a single parent.
   */
  parent_version?: string | null;
  /**
   * Multi-parent ancestry for fork/merge DAG (v2.0 §15.4). Order is
   * significant: `parent_versions[0]` is the mainline parent (same as
   * `parent_version`); subsequent entries are merged-in branches.
   */
  parent_versions?: string[];
  /** Change summary */
  changes?: VersionChanges;
  /** Tags (e.g., "release", "draft") */
  tags?: string[];
}

/**
 * Version history file structure.
 */
export interface VersionHistory {
  /** Schema version for this file */
  schema_version: string;
  /** Current document version */
  current_version: string;
  /** List of all versions */
  versions: VersionEntry[];
}

// ============================================================================
// Type Definitions - Annotations
// ============================================================================

/**
 * Text quote selector (most common).
 */
export interface TextQuoteSelector {
  type: "TextQuoteSelector";
  /** Exact text being selected */
  exact: string;
  /** Text appearing before the selection */
  prefix?: string;
  /** Text appearing after the selection */
  suffix?: string;
}

/**
 * Text position selector (character offsets).
 */
export interface TextPositionSelector {
  type: "TextPositionSelector";
  /** Starting character offset */
  start: number;
  /** Ending character offset */
  end: number;
}

/**
 * Fragment selector (for heading IDs, etc.).
 */
export interface FragmentSelector {
  type: "FragmentSelector";
  /** Fragment identifier */
  value: string;
}

/**
 * Union type for all selector types.
 */
export type AnnotationSelector =
  | TextQuoteSelector
  | TextPositionSelector
  | FragmentSelector;

/**
 * Target of an annotation.
 */
export interface AnnotationTarget {
  /** Source file being annotated */
  source: string;
  /** Selector identifying the specific target */
  selector: AnnotationSelector;
}

/**
 * Body/content of an annotation.
 */
export interface AnnotationBody {
  /** Body type */
  type: "TextualBody";
  /** The annotation text */
  value: string;
  /** Format of the value */
  format: "text/plain" | "text/markdown" | "text/html";
}

/**
 * A reply to an annotation.
 */
export interface AnnotationReply {
  /** Unique reply ID */
  id: string;
  /** ISO 8601 creation timestamp */
  created: string;
  /** Reply author */
  creator: Author;
  /** Reply body */
  body: AnnotationBody;
}

/**
 * Represents a document annotation.
 * Compatible with W3C Web Annotation Data Model.
 */
export interface Annotation {
  /** Unique annotation ID */
  id: string;
  /** Type: "Annotation" (W3C standard) */
  type: "Annotation";
  /** Motivation/purpose of the annotation */
  motivation: AnnotationType | string;
  /** ISO 8601 creation timestamp */
  created: string;
  /** ISO 8601 modification timestamp */
  modified?: string;
  /** Annotation creator */
  creator: Author;
  /** Target of the annotation */
  target: AnnotationTarget;
  /** Body/content of the annotation */
  body: AnnotationBody;
  /** MDZ-specific status */
  "mdz:status"?: AnnotationStatus | string;
  /** Replies to this annotation */
  "mdz:replies"?: AnnotationReply[];
  /** Tags */
  tags?: string[];
}

/**
 * Annotations file structure.
 */
export interface AnnotationsFile {
  /** Schema version */
  schema_version: string;
  /** JSON-LD context (W3C Web Annotation) */
  "@context"?: string;
  /** List of annotations */
  annotations: Annotation[];
}

// ============================================================================
// Type Definitions - Manifest
// ============================================================================

/**
 * License information.
 */
export interface LicenseInfo {
  /** License identifier (e.g., "CC-BY-4.0", "MIT") */
  type: string;
  /** URL to license text */
  url?: string;
}

/**
 * Document metadata section of the manifest.
 */
export interface DocumentInfo {
  /** Unique document identifier (UUID v4) */
  id: string;
  /** Document title */
  title: string;
  /** Optional subtitle */
  subtitle?: string;
  /** Brief description */
  description?: string;
  /** List of authors */
  authors?: Author[];
  /** List of contributors */
  contributors?: Author[];
  /** ISO 8601 creation timestamp */
  created: string;
  /** ISO 8601 modification timestamp */
  modified: string;
  /** ISO 8601 publication timestamp */
  published?: string;
  /** Document version (SemVer) */
  version?: string;
  /** Primary language (BCP 47) */
  language?: string;
  /** License information */
  license?: LicenseInfo | string;
  /** Copyright notice */
  copyright?: string;
  /** Keywords/tags */
  keywords?: string[];
  /** Document category */
  category?: string;
  /** Document subject */
  subject?: string;
  /** Path to cover image */
  cover_image?: string;

  // --------------------------------------------------------------------------
  // v2.0 additions (§1.1) — all OPTIONAL, backward-compatible
  // --------------------------------------------------------------------------

  /** Content-addressed identifier of the document (v2.0 §9.4). Format: `<algo>:<hex>`. */
  content_id?: string;
  /** Document profile URI for machine-checkable structural validation (v2.0 §13). */
  profile?: string;
  /** Source documents this was derived from (v2.0 §15.2). */
  derived_from?: DerivedFromEntry[];
  /** Document-level accessibility metadata (v2.0 §14.2). */
  accessibility?: DocumentAccessibility;
}

// ============================================================================
// v2.0 — Derived-from / Provenance (§15)
// ============================================================================

/**
 * A single upstream source for a v2.0 document's provenance chain.
 */
export interface DerivedFromEntry {
  /** Source document identifier (URN, URL, or UUID) */
  id: string;
  /** Optional: specific version of the source */
  version?: string;
  /** Relationship to this document */
  relation: "fork" | "merge-source" | "translation-of" | "derivative-work";
  /** Optional explanatory notes */
  notes?: string;
}

// ============================================================================
// v2.0 — Accessibility (§14)
// ============================================================================

/**
 * EPUB-aligned accessibility feature enumeration (v2.0 §14.2).
 */
export type AccessibilityFeature =
  | "captions"
  | "audio-description"
  | "sign-language"
  | "long-description"
  | "mathml"
  | "structural-navigation"
  | "display-transformability"
  | "transcript"
  | "sonification"
  | "tactile-alternative"
  | "reading-order"
  | "synchronized-audio-text";

/**
 * Document-level accessibility metadata (v2.0 §14.2).
 */
export interface DocumentAccessibility {
  /** Human-readable accessibility summary */
  summary?: string;
  /** Reading level hint (e.g., "grade-6", "grade-11", "expert") */
  reading_level?: string;
  /** Content warnings (violence, medical imagery, etc.) */
  content_warnings?: string[];
  /** Declared accessibility features */
  features?: AccessibilityFeature[];
  /** Known hazards (flashing, motion simulation, sound) */
  hazards?: Array<"flashing" | "motion-simulation" | "sound" | "none" | "unknown">;
  /** Compliance claims (e.g., "WCAG-2.2-AA") */
  api_compliance?: string[];
}

/**
 * Per-asset accessibility metadata (v2.0 §14.3).
 */
export interface AssetAccessibility {
  /** Inline long description (Markdown) */
  long_description?: string;
  /** Path to external long-description file */
  long_description_path?: string;
  /** Path to audio description track (MP3/WebM) */
  audio_description_track?: string;
  /** Path to sign-language interpretation video */
  sign_language_track?: string;
  /** Path to extended-description VTT */
  extended_descriptions?: string;
  /** Path to text transcript */
  transcript?: string;
  /** MathML fallback representation */
  mathml?: string;
  /** Path to audio sonification of data */
  sonification?: string;
  /** Path to tactile/braille alternative */
  tactile_alternative?: string;
}

// ============================================================================
// v2.0 — Asset Variants and Locale Alternatives (§17, §8)
// ============================================================================

/**
 * Per-asset variant for responsive delivery (v2.0 §17.2).
 */
export interface AssetVariant {
  /** Archive-relative path to this variant's file */
  path: string;
  /** Override MIME type (useful for format alternatives) */
  mime_type?: string;
  /** Content hash for this variant */
  content_hash?: string;
  /** File size in bytes */
  size_bytes?: number;
  /** Pixel dimensions */
  width?: number;
  height?: number;
  /** Display density (e.g., "1x", "2x", "3x") */
  density?: string;
  /** Format tokens this variant serves (e.g., ["avif"], ["webp"]) */
  formats?: string[];
  /** CSS-media-query-like conditions */
  media_conditions?: string;
}

/**
 * Per-asset locale alternative (v2.0 §8.3).
 */
export interface AssetLocaleAlternative {
  /** BCP 47 language tag */
  tag: string;
  /** Archive-relative path to the localized asset */
  path: string;
  /** Localized alt-text (for images) */
  alt_text?: string;
}

// ============================================================================
// v2.0 — Content locales, variants, includes (§8, §12, §17)
// ============================================================================

/**
 * One entry in a `content.locales.available[]` array (v2.0 §8.2).
 */
export interface LocaleAvailable {
  /** BCP 47 language tag */
  tag: string;
  /** Path to this locale's primary markdown file */
  entry_point: string;
  /** Localized document title */
  title?: string;
  /** Localized cover image path */
  cover_image?: string;
}

/**
 * Multi-locale content bundle (v2.0 §8.2).
 */
export interface ContentLocales {
  /** BCP 47 tag of the default locale */
  default: string;
  /** One entry per supported locale */
  available: LocaleAvailable[];
  /** Ordered fallback chain when no exact match found */
  fallback?: string[];
}

/**
 * Document-level variant (v2.0 §17.3).
 */
export interface ContentVariant {
  /** Variant identifier (e.g., "short", "technical") */
  id: string;
  /** Path to this variant's primary markdown */
  entry_point: string;
  /** Intended audience (e.g., "executive-summary", "specialist") */
  audience?: string;
  /** Variant title */
  title?: string;
  /** Variant description */
  description?: string;
}

/**
 * Declared transclusion target (v2.0 §12.3).
 */
export interface ContentInclude {
  /** Local identifier for this include */
  id: string;
  /** Archive-relative path, mdz:// URI, or https:// URL */
  target: string;
  /** Content hash pinning for external targets */
  content_hash?: string;
  /** Whether this include is considered trusted (default false) */
  trusted?: boolean;
}

/**
 * Additional content file reference.
 */
export interface AdditionalFile {
  /** Path to the file */
  path: string;
  /** Human-readable title */
  title?: string;
}

/**
 * Content configuration section.
 */
export interface ContentConfig {
  /** Path to main Markdown file */
  entry_point: string;
  /** Character encoding */
  encoding?: string;
  /** Markdown variant (e.g., "CommonMark", "GFM") */
  markdown_variant?: string;
  /** Markdown specification version */
  markdown_version?: string;
  /** Enabled Markdown extensions */
  extensions?: string[];
  /** Additional content files */
  additional_files?: AdditionalFile[];

  // --------------------------------------------------------------------------
  // v2.0 additions
  // --------------------------------------------------------------------------

  /** Transclusion targets declared up-front for prefetching (v2.0 §12.3) */
  includes?: ContentInclude[];
  /** Multi-locale content bundle (v2.0 §8) */
  locales?: ContentLocales;
  /** Document-level variants (v2.0 §17.3) */
  variants?: ContentVariant[];
}

/**
 * Assets inventory section.
 */
export interface AssetsInventory {
  images?: ImageAssetMetadata[];
  video?: VideoAssetMetadata[];
  audio?: AudioAssetMetadata[];
  models?: ModelAssetMetadata[];
  documents?: DocumentAssetMetadata[];
  data?: DataAssetMetadata[];
  fonts?: FontAssetMetadata[];
  other?: BaseAssetMetadata[];
}

/**
 * Custom CSS properties.
 */
export interface CustomCSSProperties {
  [key: string]: string;
}

/**
 * Alignment class definitions (v1.1).
 * Maps class names to CSS style declarations.
 */
export interface AlignmentClasses {
  /** CSS for left alignment */
  "align-left"?: string;
  /** CSS for center alignment */
  "align-center"?: string;
  /** CSS for right alignment */
  "align-right"?: string;
  /** CSS for justify alignment */
  "align-justify"?: string;
  /** Allow additional custom alignment classes */
  [key: string]: string | undefined;
}

/**
 * Styles configuration section.
 */
export interface StylesConfig {
  /** Path to main theme CSS */
  theme?: string;
  /** Path to print-specific CSS */
  print?: string;
  /** Syntax highlighting theme name */
  syntax_highlighting?: string;
  /** Custom CSS properties */
  custom_properties?: CustomCSSProperties;
  /** Alignment class definitions (v1.1) */
  alignment_classes?: AlignmentClasses;
}

/**
 * Math delimiter configuration.
 */
export interface MathDelimiters {
  /** Inline math delimiters */
  inline: [string, string];
  /** Block math delimiters */
  block: [string, string];
}

/**
 * Table of contents configuration.
 */
export interface TOCConfig {
  /** Whether TOC is enabled */
  enabled: boolean;
  /** Maximum heading depth to include */
  depth?: number;
  /** Whether to use ordered list */
  ordered?: boolean;
}

/**
 * Line numbers configuration.
 */
export interface LineNumbersConfig {
  /** Whether line numbers are enabled */
  enabled: boolean;
  /** Starting line number */
  start?: number;
}

/**
 * Footnotes configuration.
 */
export interface FootnotesConfig {
  /** Where to place footnotes */
  style: "end-of-document" | "end-of-section" | "inline";
}

/**
 * Attributes configuration (v1.1).
 * Controls block attribute and alignment parsing behavior.
 */
export interface AttributesConfig {
  /** Whether attribute parsing is enabled */
  enabled?: boolean;
  /** Whether inline styles are allowed in attributes */
  allow_inline_styles?: boolean;
}

/**
 * Rendering configuration section.
 */
export interface RenderingConfig {
  /** Math renderer to use */
  math_renderer?: "katex" | "mathjax" | "none";
  /** Math delimiters */
  math_delimiters?: MathDelimiters;
  /** Table of contents settings */
  table_of_contents?: TOCConfig;
  /** Line numbers for code blocks */
  line_numbers?: LineNumbersConfig;
  /** Footnotes settings */
  footnotes?: FootnotesConfig;
  /** Attributes configuration (v1.1) */
  attributes?: AttributesConfig;
}

/**
 * Script configuration.
 */
export interface ScriptConfig {
  /** Path to the script file */
  path: string;
  /** Script type: "module" or "script" */
  type?: "module" | "script";
  /** Subresource integrity hash */
  integrity?: string;
  /** Whether to sandbox the script */
  sandbox?: boolean;
  /** Permissions granted to the script */
  permissions?: string[];
  /** Loading strategy */
  load?: "eager" | "lazy";
}

/**
 * Interactivity configuration section.
 */
export interface InteractivityConfig {
  /** Interactive scripts */
  scripts?: ScriptConfig[];
  /** Required browser capabilities */
  required_capabilities?: string[];
  /** Optional browser capabilities */
  optional_capabilities?: string[];
  /** Fallback behavior when capabilities aren't available */
  fallback_behavior?:
    | "show-static-preview"
    | "show-message"
    | "hide"
    | "show-cached-output";
  /** Computational-cell kernel declarations (v2.0 §11.5) */
  kernels?: KernelSpec[];
}

/**
 * Kernel declaration for computational cells (v2.0 §11.5).
 */
export interface KernelSpec {
  /** Kernel identifier referenced by `::cell{kernel=...}` */
  id: string;
  /** Archive-relative path to the Jupyter-style kernelspec JSON */
  spec_path?: string;
  /** Language the kernel runs */
  language: string;
  /** Language version */
  version?: string;
  /** Package/library requirements for re-execution */
  requirements?: string[];
}

/**
 * Collaboration configuration section.
 */
export interface CollaborationConfig {
  /** Whether annotations are allowed */
  allow_annotations?: boolean;
  /** Allowed annotation types */
  annotation_types?: AnnotationType[];
  /** Whether to track changes */
  track_changes?: boolean;
  /** Whether replies are allowed */
  allow_replies?: boolean;
}

/**
 * History configuration section.
 */
export interface HistoryConfig {
  /** Whether history tracking is enabled */
  enabled?: boolean;
  /** Path to versions.json file */
  versions_file?: string;
  /** Path to fork/merge DAG (v2.0 §15.4) */
  graph_file?: string;
  /** Directory for snapshots */
  snapshots_directory?: string;
  /** Retention policy */
  retention_policy?: "all" | "major" | "recent";
  /** Diff format */
  diff_format?: "unified" | "context";
}

/**
 * Integrity configuration.
 */
export interface IntegrityConfig {
  /** Optional algorithm, which must agree with the checksum prefix. */
  algorithm?: "sha256" | "sha512" | "blake3";
  /** Checksum of the manifest itself */
  manifest_checksum?: string;
}

/**
 * Signature configuration.
 */
export interface SignatureConfig {
  /** Signer identifier */
  signed_by?: string;
  /** Signature algorithm */
  algorithm?: string;
  /** Certificate */
  certificate?: string;
  /** Signature value */
  signature?: string;
}

/**
 * Permissions configuration.
 */
export interface PermissionsConfig {
  /** Allow external link navigation */
  allow_external_links?: boolean;
  /** Allow loading external images */
  allow_external_images?: boolean;
  /** Allow external `::include` targets (v2.0 §12.4) */
  allow_external_includes?: boolean;
  /** Allow script execution */
  allow_scripts?: boolean;
  /** Allow computational-cell kernel execution (v2.0 §11.6) */
  allow_kernels?: boolean;
  /** Script sandbox level */
  script_sandbox?: "strict" | "relaxed" | "none";
}

/**
 * Security configuration section.
 */
export interface SecurityConfig {
  /** Integrity verification */
  integrity?: IntegrityConfig;
  /**
   * Digital signature (v1.1 singular form).
   * DEPRECATED in v2.0 — use `signatures[]`. Still accepted by readers.
   */
  signature?: SignatureConfig;
  /** Multi-signature chain (v2.0 §16.2) */
  signatures?: SignatureEntry[];
  /** Permissions */
  permissions?: PermissionsConfig;
}

// ============================================================================
// v2.0 — Multi-signature + DID identity (§16)
// ============================================================================

/**
 * Identity of a signer, optionally including a W3C Decentralized Identifier.
 */
export interface SignerIdentity {
  name: string;
  email?: string;
  url?: string;
  /** W3C DID per did-core (v2.0 §16.4) */
  did?: string;
  /** Specific key identifier within the DID document */
  key_id?: string;
}

/**
 * Built-in signer roles from the v2.0 spec (§16.2).
 *
 * Custom roles are supported via `CustomSignerRole` — a branded string
 * type that prevents accidental mixing of typos with built-in roles
 * while still allowing callers to opt in to a URI or application-
 * specific value explicitly.
 */
export type BuiltInSignerRole =
  | "author"
  | "reviewer"
  | "editor"
  | "publisher"
  | "notary";

/**
 * A custom signer role (e.g., a URI or application-defined identifier).
 * Construct via `customSignerRole(...)`.
 */
export type CustomSignerRole = string & { readonly __customSignerRole: unique symbol };

/**
 * Built-in role names — re-exported as a runtime-accessible set so the
 * custom-role constructor can reject values that shadow them.
 */
export const BUILT_IN_SIGNER_ROLES: ReadonlySet<BuiltInSignerRole> = new Set([
  "author",
  "reviewer",
  "editor",
  "publisher",
  "notary",
]);

/**
 * Pattern a custom signer role must match. Supports three forms:
 *   - reverse-DNS identifier:  `com.example.legal-counsel`
 *   - URI with authority:      `https://example.com/roles/translator`
 *   - URN:                     `urn:mdz:role:reviewer`
 *
 * The pattern is intentionally narrow — bare strings like "assistant" or
 * "contributor" are rejected because they look like (typo'd) built-in
 * roles and would defeat the point of opting in to a custom role. The
 * distinguishing signal is either a dot (reverse-DNS), `://` (URI with
 * authority), or `scheme:ns:...` with 2+ colons (URN).
 */
const CUSTOM_SIGNER_ROLE_PATTERN =
  /^(?:[a-z0-9]+(?:[-.][a-z0-9]+)+|[a-z][a-z0-9+.\-]*:\/\/.+|[a-z][a-z0-9+.\-]*:[^:]+:.+)$/i;

/**
 * Opt-in constructor for a custom signer role.
 *
 * Making this an explicit function call (not a `| string` union) prevents
 * callers from accidentally using a typo'd built-in role and having
 * TypeScript's literal-string inference silently accept it.
 *
 * Runtime validation:
 *   1. Rejects values equal to a built-in role — use those by name.
 *   2. Requires the custom role to be either a reverse-DNS identifier
 *      (`com.example.role`) or a URI (`https://example.com/roles/role`).
 *   3. Rejects bare lowercase words that look like possible built-in
 *      roles (must contain a `.` or `:` to signal domain-qualification).
 *
 * @throws `TypeError` if the value fails any of the above checks. The
 * compile-time brand is opt-in; the runtime check makes the brand
 * actually load-bearing.
 */
export function customSignerRole(value: string): CustomSignerRole {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(
      `customSignerRole: expected non-empty string, got ${typeof value}`,
    );
  }
  if (BUILT_IN_SIGNER_ROLES.has(value as BuiltInSignerRole)) {
    throw new TypeError(
      `customSignerRole: "${value}" is a built-in role — use the literal ` +
        `string directly rather than wrapping it.`,
    );
  }
  if (!CUSTOM_SIGNER_ROLE_PATTERN.test(value)) {
    throw new TypeError(
      `customSignerRole: "${value}" must be a reverse-DNS identifier ` +
        `(e.g. "com.example.role") or a URI (e.g. "https://example.com/roles/x"). ` +
        `Bare words are rejected to prevent typos of built-in roles from ` +
        `silently becoming "custom" roles.`,
    );
  }
  return value as CustomSignerRole;
}

/**
 * Runtime type guard — returns true if `s` is a validated custom signer role.
 */
export function isCustomSignerRole(s: unknown): s is CustomSignerRole {
  return (
    typeof s === "string" &&
    !BUILT_IN_SIGNER_ROLES.has(s as BuiltInSignerRole) &&
    CUSTOM_SIGNER_ROLE_PATTERN.test(s)
  );
}

export type SignerRole = BuiltInSignerRole | CustomSignerRole;

/**
 * One entry in v2.0's `security.signatures[]` (v2.0 §16.2).
 */
export interface SignatureEntry {
  /** Role of this signer — one of the built-in roles or an explicit `customSignerRole(...)`. */
  role: SignerRole;
  /** Signer identity */
  signer: SignerIdentity;
  /** Signature algorithm */
  algorithm: "Ed25519" | "RS256" | "ES256";
  /** What the signature covers */
  scope?: "manifest-only" | "manifest-and-content" | "full-archive";
  /** Canonicalization method for the signed data */
  canonicalization?: "jcs";
  /** When the signature was made (ISO 8601) */
  timestamp?: string;
  /** Base64 signature bytes */
  signature: string;
  /** Optional certificate chain */
  certificate?: string;
  /** Hash of the previous signature entry (signature chaining, v2.0 §16.3) */
  prev_signature?: string;
  /** URL to check for revocation status */
  revocation_url?: string;
}

/**
 * Extension configuration.
 */
export interface ExtensionConfig {
  /** Extension version */
  version: string;
  /** Extension-specific configuration */
  config?: Record<string, unknown>;
}

/**
 * Complete MDZ manifest structure.
 */
export interface MDZManifestData {
  /** JSON Schema URL (optional) */
  $schema?: string;
  /** MDZ specification version */
  mdz_version: string;
  /** Document metadata */
  document: DocumentInfo;
  /** Content configuration */
  content: ContentConfig;
  /** Assets inventory */
  assets?: AssetsInventory;
  /** Styles configuration */
  styles?: StylesConfig;
  /** Rendering configuration */
  rendering?: RenderingConfig;
  /** Interactivity configuration */
  interactivity?: InteractivityConfig;
  /** Collaboration configuration */
  collaboration?: CollaborationConfig;
  /** History configuration */
  history?: HistoryConfig;
  /** Security configuration */
  security?: SecurityConfig;
  /** Extensions */
  extensions?: Record<string, ExtensionConfig>;
  /** Custom application-specific data */
  custom?: Record<string, unknown>;
}

// ============================================================================
// Utility Functions
// ============================================================================

/**
 * Generates a UUID v4 string.
 * @returns A new UUID v4
 */
export function generateUUID(): string {
  // Use crypto.randomUUID if available (modern browsers/Node.js 19+)
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }

  // Fallback implementation
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Generates an ISO 8601 timestamp for the current time.
 * @returns ISO 8601 formatted timestamp string
 */
export function isoTimestamp(): string {
  return new Date().toISOString();
}

/**
 * Computes a checksum for binary data.
 * @param data - The data to hash
 * @param algorithm - Hash algorithm (default: "sha256")
 * @returns Checksum string in format "algorithm:hexdigest"
 */
export async function computeChecksum(
  data: ArrayBuffer | Uint8Array,
  algorithm: string = "SHA-256"
): Promise<string> {
  const name = algorithm.toLowerCase().replace("-", "");
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  return name + ":" + digestHex(name, bytes);
}

const utf8 = new TextEncoder();
// Preserve a leading BOM as part of the entry-point bytes for §9.4.
const markdownDecoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const versionPattern = /^(?:1\.(?:0|[1-9]\d*)|2\.0)\.(?:0|[1-9]\d*)$/;
const hashPattern = /^(?:(?:sha256|blake3):[a-f0-9]{64}|sha512:[a-f0-9]{128})$/;

function validFilePath(path: string): boolean {
  return validArchivePath(path) && !path.endsWith("/");
}

/** Compute the domain-separated link in §16.3.1, independent of signer trust. */
export async function sigChainPrevHashV2(previous: SignatureEntry): Promise<string> {
  // This fixed four-string record is already in JCS key order.
  const fields = JSON.stringify({
    algorithm: previous.algorithm ?? "",
    signature: previous.signature ?? "",
    signer_did: previous.signer?.did ?? "",
    timestamp: previous.timestamp ?? "",
  });
  return computeChecksum(utf8.encode("mdz-sig-chain-v2|" + fields));
}

async function verifyHash(path: string, bytes: Uint8Array, hash: string): Promise<void> {
  if (!hashPattern.test(hash)) throw new Error("Malformed hash for " + path);
  const algorithm = hash.split(":")[0];
  const computed = await computeChecksum(bytes, algorithm);
  if (hash !== computed) throw new Error("Hash mismatch for " + path);
}

/**
 * Gets the file extension from a path or filename.
 * @param filepath - The file path or name
 * @returns The extension including the dot (e.g., ".png"), or empty string
 */
export function getExtension(filepath: string): string {
  const lastDot = filepath.lastIndexOf(".");
  const lastSlash = Math.max(filepath.lastIndexOf("/"), filepath.lastIndexOf("\\"));

  if (lastDot > lastSlash && lastDot !== -1) {
    return filepath.slice(lastDot).toLowerCase();
  }
  return "";
}

/**
 * Gets the filename from a path.
 * @param filepath - The file path
 * @returns The filename component
 */
export function getFilename(filepath: string): string {
  const lastSlash = Math.max(filepath.lastIndexOf("/"), filepath.lastIndexOf("\\"));
  return lastSlash === -1 ? filepath : filepath.slice(lastSlash + 1);
}

/**
 * Determines the MIME type from a file extension.
 * @param filepath - The file path or name
 * @returns The MIME type string
 */
export function getMimeType(filepath: string): string {
  const ext = getExtension(filepath);
  return EXTENSION_TO_MIME[ext] || "application/octet-stream";
}

/**
 * Determines the asset category from a file extension.
 * @param filepath - The file path or name
 * @returns The asset category, or undefined if not recognized
 */
export function getAssetCategory(filepath: string): AssetCategory | undefined {
  const ext = getExtension(filepath);
  return EXTENSION_TO_CATEGORY[ext];
}

/**
 * Sanitizes a path for use inside the archive.
 * @param path - The path to sanitize
 * @returns The sanitized path
 */
export function sanitizePath(path: string): string {
  // Replace backslashes with forward slashes
  let sanitized = path.replace(/\\/g, "/");

  // Remove leading slashes
  sanitized = sanitized.replace(/^\/+/, "");

  // Remove path traversal attempts and empty segments
  const parts = sanitized.split("/").filter((p) => p && p !== ".." && p !== ".");

  return parts.join("/");
}

/**
 * Plain-object-only constraint — excludes arrays, Maps, Sets, and
 * Dates at the type level. These collection types would otherwise be
 * accepted under `T extends object` and silently iterated by
 * `Object.entries`, producing nonsense (indexed keys for arrays, empty
 * result for Maps). Interfaces without a string index signature still
 * satisfy this bound, so `cleanObject(author)` continues to type-check
 * without the caller having to widen to `Record<string, unknown>`.
 */
type PlainObject<T> = T extends ReadonlyArray<unknown>
  ? never
  : T extends Map<unknown, unknown>
  ? never
  : T extends Set<unknown>
  ? never
  : T extends Date
  ? never
  : T;

/**
 * Removes undefined and null values from a plain object.
 *
 * Prototype-pollution safe: keys `__proto__`, `prototype`, and `constructor`
 * are assigned via `Object.defineProperty` rather than bracket notation to
 * avoid triggering prototype mutation. This was discovered by a fast-check
 * property test that generated `{__proto__: value}` and observed the
 * resulting object's shape was wrong.
 *
 * @param obj - The plain object to clean
 * @returns A new object with only defined values (same shape as input)
 */
export function cleanObject<T extends object>(obj: PlainObject<T>): Partial<T> {
  // Runtime guard: if TS's type-level exclusions are bypassed via `any`,
  // fail fast rather than producing a silently-wrong result.
  if (Array.isArray(obj) || obj instanceof Map || obj instanceof Set || obj instanceof Date) {
    throw new TypeError(
      `cleanObject expects a plain object, got ${obj.constructor?.name ?? typeof obj}`,
    );
  }
  const result: Partial<T> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null) continue;
    // For dangerous keys, `result[key] = value` would walk up Object.prototype
    // (mutating the chain for __proto__, clobbering Object.prototype.constructor,
    // etc.). defineProperty always creates an own data property instead.
    Object.defineProperty(result, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return result;
}

// ============================================================================
// MDZManifest Class
// ============================================================================

function parseArchiveManifest(json: string | Uint8Array): { data: MDZManifestData; legacy: boolean } {
  const data = parseManifest(typeof json === "string" ? utf8.encode(json) : json);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Invalid MDZ manifest");
  }
  const legacy = "mdx_version" in data;
  if (legacy) {
    if ("mdz_version" in data) throw new Error("Conflicting manifest version fields");
    data.mdz_version = data.mdx_version;
    delete data.mdx_version;
  }
  if (typeof data.mdz_version !== "string" || !versionPattern.test(data.mdz_version)) {
    throw new Error("Invalid or missing mdz_version");
  }
  return { data: data as unknown as MDZManifestData, legacy };
}

/**
 * Manages the MDZ document manifest.
 *
 * The manifest contains all metadata about the document, including
 * document info, asset inventory, rendering preferences, and more.
 *
 * @example
 * ```typescript
 * const manifest = new MDZManifest();
 * manifest.title = "My Document";
 * manifest.addAuthor({ name: "John Doe", email: "john@example.com" });
 * ```
 */
export class MDZManifest {
  private _data: MDZManifestData;

  /**
   * Creates a new MDZManifest instance.
   * @param data - Optional initial manifest data
   */
  constructor(data?: Partial<MDZManifestData>) {
    const now = isoTimestamp();
    this._data = {
      mdz_version: MDZ_VERSION,
      document: {
        id: generateUUID(),
        title: "Untitled Document",
        created: now,
        modified: now,
      },
      content: {
        entry_point: "document.md",
        encoding: "UTF-8",
        markdown_variant: "CommonMark",
      },
      assets: {
        images: [],
        video: [],
        audio: [],
        models: [],
        documents: [],
        data: [],
        fonts: [],
        other: [],
      },
      ...data,
    };
  }

  /**
   * Creates a manifest from a plain object.
   * @param data - The manifest data object
   * @returns A new MDZManifest instance
   */
  static fromObject(data: MDZManifestData): MDZManifest {
    const manifest = new MDZManifest();
    manifest._data = data;
    return manifest;
  }

  /**
   * Creates a manifest from a JSON string.
   * @param json - The JSON string
   * @returns A new MDZManifest instance
   */
  static fromJSON(json: string): MDZManifest {
    return MDZManifest.fromObject(parseArchiveManifest(json).data);
  }

  /**
   * Converts the manifest to a plain object.
   * @returns The manifest data object
   */
  toObject(): MDZManifestData {
    return this._data;
  }

  /**
   * Converts the manifest to a JSON string.
   * @param indent - Number of spaces for indentation (default: 2)
   * @returns JSON string
   */
  toJSON(indent: number = 2): string {
    return JSON.stringify(this._data, null, indent);
  }

  // --------------------------------------------------------------------------
  // Document Properties
  // --------------------------------------------------------------------------

  /** The unique document identifier */
  get documentId(): string {
    return this._data.document.id;
  }

  /** The document title */
  get title(): string {
    return this._data.document.title;
  }

  set title(value: string) {
    this._data.document.title = value;
    this.updateModified();
  }

  /** The document subtitle */
  get subtitle(): string | undefined {
    return this._data.document.subtitle;
  }

  set subtitle(value: string | undefined) {
    this._data.document.subtitle = value;
    this.updateModified();
  }

  /** The document description */
  get description(): string | undefined {
    return this._data.document.description;
  }

  set description(value: string | undefined) {
    this._data.document.description = value;
    this.updateModified();
  }

  /** The document authors */
  get authors(): Author[] {
    return this._data.document.authors || [];
  }

  /** The document version */
  get version(): string {
    return this._data.document.version || "1.0.0";
  }

  set version(value: string) {
    this._data.document.version = value;
    this.updateModified();
  }

  /** The document creation timestamp */
  get created(): string {
    return this._data.document.created;
  }

  /** The document modification timestamp */
  get modified(): string {
    return this._data.document.modified;
  }

  /** The primary document language */
  get language(): string | undefined {
    return this._data.document.language;
  }

  set language(value: string | undefined) {
    this._data.document.language = value;
    this.updateModified();
  }

  /** The content entry point path */
  get entryPoint(): string {
    return this._data.content.entry_point;
  }

  set entryPoint(value: string) {
    this._data.content.entry_point = value;
    this.updateModified();
  }

  // --------------------------------------------------------------------------
  // Internal Methods
  // --------------------------------------------------------------------------

  /**
   * Updates the modified timestamp to the current time.
   */
  private updateModified(): void {
    this._data.document.modified = isoTimestamp();
  }

  // --------------------------------------------------------------------------
  // Author Management
  // --------------------------------------------------------------------------

  /**
   * Adds an author to the document.
   * @param author - The author to add
   */
  addAuthor(author: Author): void {
    if (!this._data.document.authors) {
      this._data.document.authors = [];
    }
    this._data.document.authors.push(cleanObject(author) as Author);
    this.updateModified();
  }

  /**
   * Adds a contributor to the document.
   * @param contributor - The contributor to add
   */
  addContributor(contributor: Author): void {
    if (!this._data.document.contributors) {
      this._data.document.contributors = [];
    }
    this._data.document.contributors.push(cleanObject(contributor) as Author);
    this.updateModified();
  }

  // --------------------------------------------------------------------------
  // Asset Management
  // --------------------------------------------------------------------------

  /**
   * Adds an asset to the manifest inventory.
   * @param metadata - The asset metadata
   * @param category - The asset category
   */
  addAsset(metadata: AssetMetadata, category: AssetCategory): void {
    if (!this._data.assets) {
      this._data.assets = {};
    }

    const categoryKey = category as keyof AssetsInventory;
    if (!this._data.assets[categoryKey]) {
      this._data.assets[categoryKey] = [];
    }

    // Type assertion needed due to union type complexity
    (this._data.assets[categoryKey] as AssetMetadata[]).push(
      cleanObject(metadata) as AssetMetadata,
    );
    this.updateModified();
  }

  /**
   * Gets assets, optionally filtered by category.
   * @param category - Optional category filter
   * @returns Array of asset metadata
   */
  getAssets(category?: AssetCategory): AssetMetadata[] {
    if (!this._data.assets) {
      return [];
    }

    if (category) {
      const categoryKey = category as keyof AssetsInventory;
      return (this._data.assets[categoryKey] as AssetMetadata[]) || [];
    }

    // Return all assets
    const allAssets: AssetMetadata[] = [];
    for (const categoryAssets of Object.values(this._data.assets)) {
      if (Array.isArray(categoryAssets)) {
        allAssets.push(...categoryAssets);
      }
    }
    return allAssets;
  }

  /**
   * Finds an asset by its path.
   * @param path - The asset path
   * @returns The asset metadata, or undefined if not found
   */
  findAsset(path: string): AssetMetadata | undefined {
    return this.getAssets().find((asset) => asset.path === path);
  }

  /**
   * Updates an existing asset's metadata.
   * @param path - The asset path
   * @param updates - The metadata updates
   * @returns True if the asset was found and updated
   */
  updateAsset(path: string, updates: Partial<AssetMetadata>): boolean {
    if (!this._data.assets) return false;

    for (const categoryAssets of Object.values(this._data.assets)) {
      if (Array.isArray(categoryAssets)) {
        const asset = categoryAssets.find((a) => a.path === path);
        if (asset) {
          Object.assign(asset, cleanObject(updates as Record<string, unknown>));
          this.updateModified();
          return true;
        }
      }
    }
    return false;
  }

  // --------------------------------------------------------------------------
  // Configuration Methods
  // --------------------------------------------------------------------------

  /**
   * Sets rendering options.
   * @param options - The rendering options to set
   */
  setRenderingOptions(options: Partial<RenderingConfig>): void {
    if (!this._data.rendering) {
      this._data.rendering = {};
    }
    Object.assign(this._data.rendering, cleanObject(options as Record<string, unknown>));
    this.updateModified();
  }

  /**
   * Sets styles configuration.
   * @param options - The styles options to set
   */
  setStylesOptions(options: Partial<StylesConfig>): void {
    if (!this._data.styles) {
      this._data.styles = {};
    }
    Object.assign(this._data.styles, cleanObject(options as Record<string, unknown>));
    this.updateModified();
  }

  /**
   * Enables collaboration features.
   * @param options - Collaboration options
   */
  enableCollaboration(options: Partial<CollaborationConfig> = {}): void {
    this._data.collaboration = {
      allow_annotations: true,
      track_changes: true,
      allow_replies: true,
      ...options,
    };
    this.updateModified();
  }

  /**
   * Enables version history tracking.
   * @param options - History options
   */
  enableHistory(options: Partial<HistoryConfig> = {}): void {
    this._data.history = {
      enabled: true,
      versions_file: "history/versions.json",
      snapshots_directory: "history/snapshots",
      retention_policy: "all",
      ...options,
    };
    this.updateModified();
  }

  /**
   * Sets custom application-specific data.
   * @param key - The data key
   * @param value - The data value
   */
  setCustomData(key: string, value: unknown): void {
    if (!this._data.custom) {
      this._data.custom = {};
    }
    this._data.custom[key] = value;
    this.updateModified();
  }

  /**
   * Gets custom application-specific data.
   * @param key - The data key
   * @returns The data value, or undefined
   */
  getCustomData<T = unknown>(key: string): T | undefined {
    return this._data.custom?.[key] as T | undefined;
  }

  // --------------------------------------------------------------------------
  // Validation
  // --------------------------------------------------------------------------

  /** Validate the serialized v2.0 schema and cross-field invariants. */
  validate(): string[] {
    const { mdz_version, document, content, security } = this._data;
    if (!versionPattern.test(mdz_version)) return ["Invalid or missing mdz_version"];

    const errors: string[] = [];
    if (mdz_version.startsWith("2.")) {
      // Use the wire representation so optional properties set to undefined
      // are omitted in exactly the same way as on save.
      errors.push(...manifestErrors(JSON.parse(this.toJSON())));
      if (security?.signature && security.signatures) {
        errors.push("security.signature and security.signatures are mutually exclusive");
      }
      const locales = content?.locales;
      if (typeof locales?.default === "string" && Array.isArray(locales.available) &&
          !locales.available.some(l => l?.tag?.toLowerCase?.() === locales.default.toLowerCase())) {
        errors.push("content.locales.default " + locales.default + " is not one of available[].tag");
      }
    } else {
      // v1.x archives use the original required document fields.
      if (!document?.id || !document.title || !document.created || !document.modified) {
        errors.push("Missing required document fields");
      }
      if (!validFilePath(content?.entry_point)) errors.push("Invalid content.entry_point");
    }
    if (content?.entry_point === "manifest.json") errors.push("Invalid content.entry_point");
    return errors;
  }

  /**
   * Checks if the manifest is valid.
   * @returns True if valid, false otherwise
   */
  isValid(): boolean {
    return this.validate().length === 0;
  }

  // ==========================================================================
  // v2.0 helpers — §8 Internationalization
  // ==========================================================================

  /**
   * Add a locale to `content.locales.available` and ensure a default exists.
   * First locale added becomes the default unless one is already set.
   */
  addLocale(locale: LocaleAvailable): void {
    if (!this._data.content.locales) {
      this._data.content.locales = {
        default: locale.tag,
        available: [],
      };
    }
    this._data.content.locales.available.push(locale);
    this.updateModified();
  }

  /** Get the list of available locale tags, or [] if none declared. */
  getLocaleTags(): string[] {
    return (this._data.content.locales?.available ?? []).map((l) => l.tag);
  }

  /**
   * Resolve the effective locale for a viewer preference (v2.0 §8.4).
   * Returns a locale entry from `available[]`, or null if none declared.
   */
  resolveLocale(preferred: string[]): LocaleAvailable | null {
    const loc = this._data.content.locales;
    if (!loc) return null;
    for (const tag of [...preferred, ...(loc.fallback ?? []), loc.default]) {
      const match = loc.available.find(a => a.tag.toLowerCase() === tag.toLowerCase());
      if (match) return match;
    }
    return null;
  }

  // ==========================================================================
  // v2.0 helpers — §12 Transclusion
  // ==========================================================================

  /** Register a transclusion target for prefetching (v2.0 §12.3). */
  addInclude(include: ContentInclude): void {
    if (!this._data.content.includes) this._data.content.includes = [];
    this._data.content.includes.push(include);
    this.updateModified();
  }

  // ==========================================================================
  // v2.0 helpers — §17 Document Variants
  // ==========================================================================

  /** Declare a document-level content variant (v2.0 §17.3). */
  addVariant(variant: ContentVariant): void {
    if (!this._data.content.variants) this._data.content.variants = [];
    this._data.content.variants.push(variant);
    this.updateModified();
  }

  // ==========================================================================
  // v2.0 helpers — §13 Profiles
  // ==========================================================================

  /** Set the document profile URI (v2.0 §13.2). */
  setProfile(uri: string): void {
    this._data.document.profile = uri;
    this.updateModified();
  }

  // ==========================================================================
  // v2.0 helpers — §14 Accessibility
  // ==========================================================================

  /** Set document-level accessibility metadata (v2.0 §14.2). */
  setAccessibility(a11y: DocumentAccessibility): void {
    this._data.document.accessibility = a11y;
    this.updateModified();
  }

  // ==========================================================================
  // v2.0 helpers — §15 Provenance
  // ==========================================================================

  /** Record a derived-from entry for provenance tracking (v2.0 §15.2). */
  addDerivedFrom(entry: DerivedFromEntry): void {
    if (!this._data.document.derived_from) {
      this._data.document.derived_from = [];
    }
    this._data.document.derived_from.push(entry);
    this.updateModified();
  }

  // ==========================================================================
  // v2.0 helpers — §16 Multi-Signature
  // ==========================================================================

  /**
   * Add a signature entry (v2.0 §16.2).
   *
   * Chain policy: when adding entry N > 0, the caller MUST supply
   * `entry.prev_signature` — it's the author's commitment that this
   * entry follows the previous one. Without it, a middle entry could
   * be inserted or reordered and a later chain-verifier couldn't
   * detect it. This throws at insertion time rather than deferring to
   * `validate()` because silently accepting a broken chain lets
   * authors ship documents that will fail verification downstream.
   *
   * Refusing when a legacy `security.signature` is set prevents the
   * ambiguous "both" state that `validate()` flags (invariant 2 above);
   * callers must delete the legacy field explicitly to migrate.
   */
  addSignature(entry: SignatureEntry): void {
    if (!this._data.security) this._data.security = {};
    if (this._data.security.signature) {
      throw new Error(
        "Cannot addSignature: legacy `security.signature` (v1.1 singular) is " +
          "still present. Delete it first to migrate to `signatures[]`.",
      );
    }
    if (!this._data.security.signatures?.length && entry.prev_signature !== undefined) {
      throw new Error("addSignature: the root cannot set prev_signature");
    }
    if (!this._data.security.signatures) this._data.security.signatures = [];
    const existing = this._data.security.signatures;
    if (existing.length > 0 && !entry.prev_signature) {
      throw new Error(
        `addSignature: entry at index ${existing.length} requires ` +
          `prev_signature (§16.3.1 digest of the previous entry) to ` +
          `preserve chain integrity.`,
      );
    }
    existing.push(entry);
    this.updateModified();
  }

  /** Check §16 chain links. This does not authenticate signers or signatures. */
  async verifySignatureChain(): Promise<void> {
    const entries = this._data.security?.signatures;
    if (!entries) return;
    if (this._data.security?.signature || !entries.length ||
        entries[0].prev_signature !== undefined) {
      throw new Error("Invalid signature chain root");
    }
    for (let i = 1; i < entries.length; i++) {
      if (entries[i].prev_signature !== await sigChainPrevHashV2(entries[i - 1])) {
        throw new Error("Invalid prev_signature at index " + i);
      }
    }
  }

  // ==========================================================================
  // v2.0 helpers — §11 Computational Cells
  // ==========================================================================

  /** Register a kernel spec for computational cells (v2.0 §11.5). */
  addKernel(spec: KernelSpec): void {
    if (!this._data.interactivity) this._data.interactivity = {};
    if (!this._data.interactivity.kernels) this._data.interactivity.kernels = [];
    this._data.interactivity.kernels.push(spec);
    this.updateModified();
  }
}

// ============================================================================
// MDZDocument Class
// ============================================================================

/**
 * Options for creating a new MDZ document.
 */
export interface CreateDocumentOptions {
  /** Author name */
  author?: string;
  /** Author email */
  authorEmail?: string;
  /** Document description */
  description?: string;
  /** Document language (BCP 47) */
  language?: string;
  /** Initial document version */
  version?: string;
}

/**
 * Options for saving an MDZ document.
 */
export interface SaveOptions {
  /** Compression level (0-9, default: 6) */
  compressionLevel?: number;
  /** Add a SHA-256 document.content_id if absent. Existing digests retain their algorithm on edits. */
  includeChecksums?: boolean;
}

/**
 * @deprecated Removed alongside `MDZDocument.toHTML` on 2026-04-25
 * because the Phase 2.1 `<mdz-viewer>` web component is the
 * production-ready renderer. The interface declaration is kept for
 * type-only backward compat — no runtime code reads it. Will be
 * removed entirely after the 2027-01-01 deprecation cliff.
 */
export interface HTMLExportOptions {
  /** Whether to embed assets as base64 */
  embedAssets?: boolean;
  /** Custom CSS to include */
  customCSS?: string;
  /** Whether to include a TOC */
  includeTOC?: boolean;
}

/**
 * Main class for working with MDZ documents.
 *
 * This class provides a high-level API for creating, reading, and
 * manipulating MDZ files.
 *
 * @example
 * ```typescript
 * // Create a new document
 * const doc = MDZDocument.create("My Report", { author: "Jane Doe" });
 * doc.setContent("# Introduction\n\nThis is my report...");
 * await doc.addImage("figure1.png", { altText: "Figure 1" });
 * await doc.save("report.mdz");
 *
 * // Open an existing document
 * const doc = await MDZDocument.open(fileData);
 * console.log(doc.content);
 * ```
 */
export class MDZDocument {
  private _manifest: MDZManifest;
  private _content: string;
  private _assets: Map<string, Uint8Array>;
  private _versions: VersionEntry[];
  private _annotations: Annotation[];
  // Remember the input state even after the caller edits the normalized model.
  private _protectedLegacy = false;
  private _sourceManifest?: Record<string, unknown>;
  private _contentSource?: { markdown: string; id?: string; protected: boolean };

  private contentState() {
    const { document, security } = this._manifest.toObject();
    return {
      markdown: this._content,
      id: document.content_id,
      protected: Boolean(security?.signature || security?.signatures?.length ||
        security?.integrity?.manifest_checksum || this._assets.has("security/signatures.json")),
    };
  }

  /**
   * Creates a new MDZDocument instance.
   * This constructor is private; use static factory methods instead.
   */
  private constructor() {
    this._manifest = new MDZManifest();
    this._content = "";
    this._assets = new Map();
    this._versions = [];
    this._annotations = [];
  }

  // --------------------------------------------------------------------------
  // Static Factory Methods
  // --------------------------------------------------------------------------

  /**
   * Creates a new MDZ document.
   *
   * @param title - Document title
   * @param options - Additional creation options
   * @returns A new MDZDocument instance
   *
   * @example
   * ```typescript
   * const doc = MDZDocument.create("My Document", {
   *   author: "John Doe",
   *   authorEmail: "john@example.com",
   *   description: "A sample document",
   * });
   * ```
   */
  static create(title: string, options: CreateDocumentOptions = {}): MDZDocument {
    const doc = new MDZDocument();
    doc._manifest.title = title;

    if (options.description) {
      doc._manifest.description = options.description;
    }

    if (options.language) {
      doc._manifest.language = options.language;
    }

    if (options.version) {
      doc._manifest.version = options.version;
    }

    if (options.author) {
      doc._manifest.addAuthor({
        name: options.author,
        email: options.authorEmail,
        role: "author",
      });
    }

    // Set default content
    doc._content = `# ${title}\n\n`;

    return doc;
  }

  /**
   * Opens an existing MDZ file from binary data.
   *
   * @param data - The MDZ file data (ArrayBuffer, Uint8Array, or Blob)
   * @returns Promise resolving to the MDZDocument
   * @throws Error if the file is not a valid MDZ archive
   *
   * @example
   * ```typescript
   * // From file input
   * const file = fileInput.files[0];
   * const doc = await MDZDocument.open(file);
   *
   * // From ArrayBuffer
   * const response = await fetch("document.mdz");
   * const data = await response.arrayBuffer();
   * const doc = await MDZDocument.open(data);
   * ```
   */
  static async open(data: ArrayBuffer | Uint8Array | Blob): Promise<MDZDocument> {
    const doc = new MDZDocument();

    // Load the ZIP archive
    const zip = new JSZip();
    // JSZip ordinarily replaces repeated ZIP entries. Reject ambiguous names
    // before they can overwrite a previous file, including normalized aliases.
    zip.files = new Proxy(zip.files, {
      set(files, name, file) {
        if (Object.prototype.hasOwnProperty.call(files, name)) {
          throw new Error("Duplicate ZIP path: " + String(name));
        }
        return Reflect.set(files, name, file);
      },
    });
    const blob = typeof Blob !== "undefined" && data instanceof Blob ? data : undefined;
    await zip.loadAsync(blob ? await blob.arrayBuffer() : data);

    zip.forEach((path, file) => {
      if (!validArchivePath(path) ||
          (file.unsafeOriginalName !== undefined && file.unsafeOriginalName !== path)) {
        throw new Error("Unsafe ZIP path: " + (file.unsafeOriginalName ?? path));
      }
    });

    // Read and parse manifest
    const manifestFile = zip.file("manifest.json");
    if (!manifestFile) {
      throw new Error("Invalid MDZ file: missing manifest.json");
    }
    const manifestBytes = await manifestFile.async("uint8array");
    const parsed = parseArchiveManifest(manifestBytes);
    doc._manifest = MDZManifest.fromObject(parsed.data);
    if (parsed.legacy) doc._sourceManifest = JSON.parse(new TextDecoder().decode(manifestBytes));
    let legacy = parsed.legacy || blob?.type === "application/vnd.mdx-container+zip" ||
      (typeof File !== "undefined" && data instanceof File && /\.mdx$/i.test(data.name));

    // Read main content
    const entryPoint = parsed.data.content?.entry_point;
    if (!entryPoint) throw new Error("Invalid MDZ file: missing content.entry_point");
    const contentFile = zip.file(entryPoint);
    if (!contentFile) {
      throw new Error(`Invalid MDZ file: missing ${entryPoint}`);
    }
    doc._content = markdownDecoder.decode(await contentFile.async("uint8array"));
    for (const { path } of contentFiles(parsed.data)) {
      if (!validFilePath(path) || path === "manifest.json" || !zip.file(path)) {
        throw new Error("Invalid or missing content entry point: " + path);
      }
    }

    // Load all other files as assets
    const promises: Promise<void>[] = [];

    zip.forEach((relativePath: string, zipEntry: JSZip.JSZipObject) => {
      if (relativePath !== "manifest.json" && relativePath !== entryPoint && !zipEntry.dir) {
        promises.push(
          (async () => {
            const data = await zipEntry.async("uint8array");
            doc._assets.set(relativePath, data);
          })()
        );
      }
    });

    await Promise.all(promises);
    if (parsed.data.mdz_version.startsWith("2.")) {
      const members = Object.keys(zip.files).map(name => ({ name, size: 0 }));
      const errors = archiveErrors(parsed.data, members, false);
      if (errors.length) throw new Error(errors.join(", "));
    }

    // Load version history if present
    const versionsFile = zip.file("history/versions.json");
    if (versionsFile) {
      const versionsText = await versionsFile.async("text");
      const versionsData = JSON.parse(versionsText) as VersionHistory;
      doc._versions = versionsData.versions || [];
    }

    // Load annotations if present
    const annotationsFile = zip.file("annotations/annotations.json");
    if (annotationsFile) {
      const annotationsText = await annotationsFile.async("text");
      const annotationsData = JSON.parse(annotationsText) as AnnotationsFile;
      doc._annotations = annotationsData.annotations || [];
      // Normalize legacy keys at the archive boundary, preserving opaque IDs.
      for (const annotation of doc._annotations) {
        if (("mdx:status" in annotation && "mdz:status" in annotation) ||
            ("mdx:replies" in annotation && "mdz:replies" in annotation)) {
          throw new Error("Conflicting annotation fields");
        }
        if ("mdx:status" in annotation || "mdx:replies" in annotation) legacy = true;
        const original = annotation as Annotation & {
          "mdx:status"?: string;
          "mdx:replies"?: AnnotationReply[];
        };
        if ("mdx:status" in original) annotation["mdz:status"] ??= original["mdx:status"];
        if ("mdx:replies" in original) annotation["mdz:replies"] ??= original["mdx:replies"];
        delete original["mdx:status"];
        delete original["mdx:replies"];
      }
    }

    doc._contentSource = doc.contentState();
    doc._protectedLegacy = legacy && doc._contentSource.protected;
    return doc;
  }

  /**
   * Opens an MDZ file from a File object (browser).
   *
   * @param file - The File object
   * @returns Promise resolving to the MDZDocument
   */
  static async openFile(file: File): Promise<MDZDocument> {
    return MDZDocument.open(file);
  }

  // --------------------------------------------------------------------------
  // Properties
  // --------------------------------------------------------------------------

  /** The document title */
  get title(): string {
    return this._manifest.title;
  }

  set title(value: string) {
    this._manifest.title = value;
  }

  /** The main Markdown content */
  get content(): string {
    return this._content;
  }

  /** The document manifest */
  get manifest(): MDZManifest {
    return this._manifest;
  }

  /** The document version */
  get version(): string {
    return this._manifest.version;
  }

  /** The document ID */
  get id(): string {
    return this._manifest.documentId;
  }

  /** The document authors */
  get authors(): Author[] {
    return this._manifest.authors;
  }

  // --------------------------------------------------------------------------
  // Content Management
  // --------------------------------------------------------------------------

  /**
   * Sets the main document content.
   *
   * @param markdown - The Markdown content
   *
   * @example
   * ```typescript
   * doc.setContent(`
   * # My Document
   *
   * This is the introduction.
   *
   * ## Section 1
   *
   * Content goes here...
   * `);
   * ```
   */
  setContent(markdown: string): void {
    this._content = markdown;
  }

  /**
   * Appends content to the document.
   *
   * @param markdown - The Markdown content to append
   */
  appendContent(markdown: string): void {
    this._content += markdown;
  }

  /**
   * Gets the main document content.
   *
   * @returns The Markdown content
   */
  getContent(): string {
    return this._content;
  }

  /** Store the Markdown for a locale, variant or local transclusion. */
  setContentEntry(path: string, markdown: string): void {
    if (!validFilePath(path) || path === "manifest.json" || /^(assets|security|history|annotations|styles)\//.test(path)) {
      throw new Error("Invalid content path: " + path);
    }
    if (path === this._manifest.entryPoint) this.setContent(markdown);
    else this._assets.set(path, utf8.encode(markdown));
  }

  private contentAt(path: string): string {
    if (path === this._manifest.entryPoint) return this._content;
    const data = this._assets.get(path);
    if (!data) throw new Error("Missing content entry: " + path);
    return markdownDecoder.decode(data);
  }

  /** Resolve viewer preferences, then the declared fallback and default. */
  getLocalizedContent(preferred: string[] = []): string {
    const locale = this._manifest.resolveLocale(preferred);
    if (!locale && this._manifest.toObject().content.locales) throw new Error("Invalid locale default");
    return this.contentAt(locale?.entry_point ?? this._manifest.entryPoint);
  }

  getVariantContent(id: string): string {
    const variant = this._manifest.toObject().content.variants?.find(v => v.id === id);
    if (!variant) throw new Error("Unknown variant: " + id);
    return this.contentAt(variant.entry_point);
  }

  // --------------------------------------------------------------------------
  // Asset Management
  // --------------------------------------------------------------------------

  /**
   * Adds an asset from binary data.
   *
   * @param data - The asset data
   * @param filename - The filename to use
   * @param options - Additional options
   * @returns The internal path for Markdown reference
   *
   * @example
   * ```typescript
   * const imageData = await fetch("image.png").then(r => r.arrayBuffer());
   * const path = await doc.addAssetFromData(
   *   new Uint8Array(imageData),
   *   "figure-01.png",
   *   { altText: "Figure 1: Architecture Diagram" }
   * );
   * // Use in markdown: ![Figure 1](assets/images/figure-01.png)
   * ```
   */
  async addAssetFromData(
    data: Uint8Array | ArrayBuffer,
    filename: string,
    options: AddAssetOptions = {}
  ): Promise<string> {
    const uint8Data = new Uint8Array(data);
    const requested = options.category || getAssetCategory(filename) || AssetCategory.OTHER;
    const category = requested === AssetCategory.SCRIPTS ? AssetCategory.OTHER : requested;
    const prefix = category === AssetCategory.STYLES ? "styles" : "assets/" + category;
    const internalPath = prefix + "/" + (options.targetName || filename);
    if (!validFilePath(internalPath)) throw new Error("Invalid asset path: " + internalPath);

    // Styles have their own top-level directory and manifest configuration.
    if (category === AssetCategory.STYLES) {
      this._assets.set(internalPath, uint8Data);
      return internalPath;
    }
    const checksum = await computeChecksum(uint8Data);

    // Build metadata
    const metadata: AssetMetadata = {
      path: internalPath,
      mime_type: getMimeType(filename),
      size_bytes: uint8Data.length,
      content_hash: checksum,
    };

    // Add category-specific metadata
    if (category === AssetCategory.IMAGES) {
      (metadata as ImageAssetMetadata).alt_text = options.altText;
      (metadata as ImageAssetMetadata).title = options.title;
      (metadata as ImageAssetMetadata).credit = options.credit;
    }

    // Add any additional metadata from options
    for (const [key, value] of Object.entries(options)) {
      if (
        !["targetName", "altText", "title", "credit", "category", "description",
          "content_hash", "checksum", "path", "size_bytes", "__proto__", "constructor", "prototype"].includes(
          key
        ) &&
        value !== undefined
      ) {
        (metadata as unknown as Record<string, unknown>)[key] = value;
      }
    }

    if (options.description) {
      metadata.description = options.description;
    }

    // Add to manifest
    if (!this._manifest.updateAsset(internalPath, metadata)) {
      this._manifest.addAsset(metadata, category);
    } else {
      delete this._manifest.findAsset(internalPath)!.checksum;
    }
    this._assets.set(internalPath, uint8Data);

    return internalPath;
  }

  /**
   * Adds an asset from a File object (browser).
   *
   * @param file - The File object
   * @param options - Additional options
   * @returns The internal path for Markdown reference
   */
  async addAssetFromFile(file: File, options: AddAssetOptions = {}): Promise<string> {
    const data = await file.arrayBuffer();
    return this.addAssetFromData(new Uint8Array(data), file.name, options);
  }

  /**
   * Convenience method for adding an image.
   *
   * @param data - Image data
   * @param filename - Image filename
   * @param options - Image options
   * @returns The internal path
   */
  async addImage(
    data: Uint8Array | ArrayBuffer,
    filename: string,
    options: {
      altText?: string;
      title?: string;
      credit?: string;
      width?: number;
      height?: number;
    } = {}
  ): Promise<string> {
    return this.addAssetFromData(data, filename, {
      ...options,
      category: AssetCategory.IMAGES,
    });
  }

  /**
   * Convenience method for adding a video.
   *
   * @param data - Video data
   * @param filename - Video filename
   * @param options - Video options
   * @returns The internal path
   */
  async addVideo(
    data: Uint8Array | ArrayBuffer,
    filename: string,
    options: {
      poster?: string;
      durationSeconds?: number;
      width?: number;
      height?: number;
    } = {}
  ): Promise<string> {
    return this.addAssetFromData(data, filename, {
      ...options,
      category: AssetCategory.VIDEO,
    });
  }

  /**
   * Convenience method for adding a 3D model.
   *
   * @param data - Model data
   * @param filename - Model filename
   * @param options - Model options
   * @returns The internal path
   */
  async add3DModel(
    data: Uint8Array | ArrayBuffer,
    filename: string,
    options: {
      preview?: string;
      formatVersion?: string;
    } = {}
  ): Promise<string> {
    return this.addAssetFromData(data, filename, {
      ...options,
      category: AssetCategory.MODELS,
    });
  }

  /**
   * Convenience method for adding a data file.
   *
   * @param data - Data file content
   * @param filename - Data filename
   * @param options - Data options
   * @returns The internal path
   */
  async addData(
    data: Uint8Array | ArrayBuffer | string,
    filename: string,
    options: {
      rows?: number;
      columns?: number;
      hasHeader?: boolean;
    } = {}
  ): Promise<string> {
    const uint8Data =
      typeof data === "string" ? new TextEncoder().encode(data) : data;
    return this.addAssetFromData(
      uint8Data instanceof ArrayBuffer ? new Uint8Array(uint8Data) : uint8Data,
      filename,
      {
        ...options,
        category: AssetCategory.DATA,
      }
    );
  }

  /**
   * Gets asset data by internal path.
   *
   * @param path - The internal path
   * @returns The asset data, or undefined if not found
   */
  getAsset(path: string): Uint8Array | undefined {
    return this._assets.get(path);
  }

  /**
   * Gets asset data as a string (for text-based assets).
   *
   * @param path - The internal path
   * @returns The asset content as string, or undefined
   */
  getAssetAsString(path: string): string | undefined {
    const data = this._assets.get(path);
    if (data) {
      return new TextDecoder().decode(data);
    }
    return undefined;
  }

  /**
   * Gets asset data as a Blob (for use in browsers).
   *
   * @param path - The internal path
   * @returns A Blob, or undefined if not found
   */
  getAssetAsBlob(path: string): Blob | undefined {
    const data = this._assets.get(path);
    if (data) {
      const mimeType = getMimeType(path);
      return new Blob([data as BlobPart], { type: mimeType });
    }
    return undefined;
  }

  /**
   * Gets a URL for an asset (creates an object URL).
   * Remember to revoke the URL when done using URL.revokeObjectURL().
   *
   * @param path - The internal path
   * @returns An object URL, or undefined if not found
   */
  getAssetURL(path: string): string | undefined {
    const blob = this.getAssetAsBlob(path);
    if (blob) {
      return URL.createObjectURL(blob);
    }
    return undefined;
  }

  /**
   * Lists all asset paths in the document.
   *
   * @param category - Optional category filter
   * @returns Array of internal paths
   */
  listAssets(category?: AssetCategory): string[] {
    if (category) {
      const prefix = category === AssetCategory.STYLES ? "styles/" : `assets/${category}/`;
      return Array.from(this._assets.keys()).filter((p) => p.startsWith(prefix));
    }
    return Array.from(this._assets.keys());
  }

  /**
   * Checks if an asset exists.
   *
   * @param path - The internal path
   * @returns True if the asset exists
   */
  hasAsset(path: string): boolean {
    return this._assets.has(path);
  }

  /**
   * Removes an asset from the document.
   *
   * @param path - The internal path
   * @returns True if the asset was removed
   */
  removeAsset(path: string): boolean {
    if (!this._assets.delete(path)) return false;
    for (const assets of Object.values(this._manifest.toObject().assets ?? {})) {
      if (!Array.isArray(assets)) continue;
      const index = assets.findIndex(asset => asset.path === path);
      if (index >= 0) assets.splice(index, 1);
    }
    return true;
  }

  /** Verify §9 SHA-256, SHA-512 and BLAKE3 hashes over the uncompressed bytes. */
  async verifyIntegrity(): Promise<void> {
    await this.verifyContents(this._content);
  }

  private async verifyContents(markdown: string): Promise<void> {
    const manifest = this._manifest.toObject();
    const integrity = manifest.security?.integrity;
    if (integrity?.manifest_checksum !== undefined) {
      const { manifest_checksum, ...rest } = integrity;
      if (rest.algorithm && !manifest_checksum.startsWith(rest.algorithm + ":")) {
        throw new Error("Inconsistent manifest checksum algorithm");
      }
      const source = this._sourceManifest ?? manifest;
      await verifyHash("manifest.json", manifestChecksumBytes({ ...source }), manifest_checksum);
    }
    if (manifest.document.content_id !== undefined) {
      await verifyHash(this._manifest.entryPoint, utf8.encode(markdown), manifest.document.content_id);
    }
    for (const { asset } of assetFiles(manifest)) {
      const bytes = this._assets.get(asset.path);
      if (!bytes) throw new Error("Missing asset: " + asset.path);
      if (asset.size_bytes !== undefined && bytes.length !== asset.size_bytes) {
        throw new Error("Incorrect size_bytes for " + asset.path);
      }
      if (asset.content_hash && asset.checksum && asset.content_hash !== asset.checksum) {
        throw new Error("Conflicting asset hashes for " + asset.path);
      }
      const hash = asset.content_hash ?? asset.checksum;
      if (hash !== undefined) await verifyHash(asset.path, bytes, hash);
    }
    for (const [path, bytes] of this._assets) {
      if (!path.startsWith("assets/by-hash/")) continue;
      const hash = byHashDigest(path);
      if (!hash) throw new Error("Invalid content-addressed asset: " + path);
      await verifyHash(path, bytes, hash);
    }
  }

  // --------------------------------------------------------------------------
  // Version History
  // --------------------------------------------------------------------------

  /**
   * Creates a new version snapshot.
   *
   * @param version - Version string (SemVer recommended)
   * @param message - Version message/description
   * @param author - Author of this version
   * @param changes - Optional change summary
   *
   * @example
   * ```typescript
   * doc.createVersion("1.1.0", "Added new section on deployment", {
   *   name: "John Doe",
   *   email: "john@example.com",
   * }, {
   *   summary: "Added deployment documentation",
   *   added: ["Section 5: Deployment"],
   *   modified: ["README.md"],
   * });
   * ```
   */
  createVersion(
    version: string,
    message: string,
    author: Author,
    changes?: VersionChanges
  ): void {
    // Enable history if not already enabled
    if (!this._manifest.toObject().history?.enabled) {
      this._manifest.enableHistory();
    }

    // Store current content as snapshot
    const snapshotPath = `history/snapshots/v${version}.md`;
    this._assets.set(snapshotPath, new TextEncoder().encode(this._content));

    // Determine parent version
    const parentVersion =
      this._versions.length > 0
        ? this._versions[this._versions.length - 1].version
        : null;

    // Create version entry
    const entry: VersionEntry = {
      version,
      timestamp: isoTimestamp(),
      author: cleanObject(author) as Author,
      message,
      snapshot: {
        type: SnapshotType.FULL,
        path: snapshotPath,
      },
      parent_version: parentVersion,
      changes,
    };

    this._versions.push(entry);
    this._manifest.version = version;
  }

  /**
   * Gets the version history.
   *
   * @returns Array of version entries
   */
  getVersionHistory(): VersionEntry[] {
    return [...this._versions];
  }

  /**
   * Gets content from a specific version.
   *
   * @param version - The version to retrieve
   * @returns The content, or undefined if not found
   */
  getVersionContent(version: string): string | undefined {
    const entry = this._versions.find((v) => v.version === version);
    if (entry?.snapshot?.path) {
      return this.getAssetAsString(entry.snapshot.path);
    }
    return undefined;
  }

  /**
   * Restores the document to a specific version.
   *
   * @param version - The version to restore
   * @returns True if successful
   */
  restoreVersion(version: string): boolean {
    const content = this.getVersionContent(version);
    if (content !== undefined) {
      this._content = content;
      return true;
    }
    return false;
  }

  // --------------------------------------------------------------------------
  // Annotations
  // --------------------------------------------------------------------------

  /**
   * Adds an annotation to the document.
   *
   * @param type - Annotation type
   * @param author - Annotation author
   * @param targetText - The text being annotated
   * @param body - Annotation body text
   * @param options - Additional options
   * @returns The annotation ID
   *
   * @example
   * ```typescript
   * const annId = doc.addAnnotation(
   *   AnnotationType.COMMENT,
   *   { name: "Reviewer" },
   *   "important concept",
   *   "This needs more explanation.",
   *   { tags: ["needs-work"] }
   * );
   * ```
   */
  addAnnotation(
    type: AnnotationType,
    author: Author,
    targetText: string,
    body: string,
    options: {
      tags?: string[];
      prefix?: string;
      suffix?: string;
    } = {}
  ): string {
    // Enable collaboration if not already enabled
    if (!this._manifest.toObject().collaboration?.allow_annotations) {
      this._manifest.enableCollaboration();
    }

    const annId = `urn:mdz:annotation:${generateUUID()}`;

    const annotation: Annotation = {
      id: annId,
      type: "Annotation",
      motivation: type,
      created: isoTimestamp(),
      creator: cleanObject(author) as Author,
      target: {
        source: this._manifest.entryPoint,
        selector: {
          type: "TextQuoteSelector",
          exact: targetText,
          prefix: options.prefix,
          suffix: options.suffix,
        },
      },
      body: {
        type: "TextualBody",
        value: body,
        format: "text/plain",
      },
      "mdz:status": AnnotationStatus.OPEN,
      tags: options.tags,
    };

    this._annotations.push(annotation);
    return annId;
  }

  /**
   * Gets annotations, optionally filtered by type.
   *
   * @param type - Optional type filter
   * @returns Array of annotations
   */
  getAnnotations(type?: AnnotationType): Annotation[] {
    if (type) {
      return this._annotations.filter((a) => a.motivation === type);
    }
    return [...this._annotations];
  }

  /**
   * Gets an annotation by ID.
   *
   * @param id - The annotation ID
   * @returns The annotation, or undefined
   */
  getAnnotation(id: string): Annotation | undefined {
    return this._annotations.find((a) => a.id === id);
  }

  /**
   * Updates an annotation's status.
   *
   * @param id - The annotation ID
   * @param status - The new status
   * @returns True if the annotation was found and updated
   */
  updateAnnotationStatus(id: string, status: AnnotationStatus): boolean {
    const annotation = this._annotations.find((a) => a.id === id);
    if (annotation) {
      annotation["mdz:status"] = status;
      annotation.modified = isoTimestamp();
      return true;
    }
    return false;
  }

  /**
   * Adds a reply to an annotation.
   *
   * @param annotationId - The parent annotation ID
   * @param author - Reply author
   * @param body - Reply text
   * @returns The reply ID, or undefined if annotation not found
   */
  addAnnotationReply(
    annotationId: string,
    author: Author,
    body: string
  ): string | undefined {
    const annotation = this._annotations.find((a) => a.id === annotationId);
    if (annotation) {
      const replyId = `${annotationId}:reply:${generateUUID().slice(0, 8)}`;

      if (!annotation["mdz:replies"]) {
        annotation["mdz:replies"] = [];
      }

      annotation["mdz:replies"].push({
        id: replyId,
        created: isoTimestamp(),
        creator: cleanObject(author) as Author,
        body: {
          type: "TextualBody",
          value: body,
          format: "text/plain",
        },
      });

      annotation.modified = isoTimestamp();
      return replyId;
    }
    return undefined;
  }

  /**
   * Removes an annotation.
   *
   * @param id - The annotation ID
   * @returns True if the annotation was removed
   */
  removeAnnotation(id: string): boolean {
    const index = this._annotations.findIndex((a) => a.id === id);
    if (index !== -1) {
      this._annotations.splice(index, 1);
      return true;
    }
    return false;
  }

  // --------------------------------------------------------------------------
  // Save and Export
  // --------------------------------------------------------------------------

  /**
   * Saves the document to an MDZ file (returns as Blob).
   *
   * @param options - Save options
   * @returns A Blob containing the MDZ file
   *
   * @example
   * ```typescript
   * const blob = await doc.save();
   *
   * // Download in browser
   * const url = URL.createObjectURL(blob);
   * const a = document.createElement("a");
   * a.href = url;
   * a.download = "document.mdz";
   * a.click();
   * URL.revokeObjectURL(url);
   * ```
   */
  async save(options: SaveOptions = {}): Promise<Blob> {
    if (this._protectedLegacy) {
      throw new Error(
        "Cannot save a protected legacy archive. Reissue it with the original authoring tool " +
        "to avoid invalidating signatures or the manifest checksum."
      );
    }

    // Validate manifest
    const errors = this._manifest.validate();
    if (errors.length > 0) {
      throw new Error(`Invalid manifest: ${errors.join(", ")}`);
    }

    await this._manifest.verifySignatureChain();
    const source = this._contentSource;
    const current = this.contentState();
    const edited = source && source.markdown !== current.markdown;
    if (edited && source.protected) {
      throw new Error("Cannot edit the content of a protected archive");
    }
    // Only refresh an inherited digest after checking the original bytes.
    // A caller-supplied digest must match the current content as given.
    const refresh = edited && source.id !== undefined && source.id === current.id;
    const add = options.includeChecksums && current.id === undefined;
    if ((refresh || add) && current.protected) {
      throw new Error("Cannot change checksums on a protected manifest");
    }
    await this.verifyContents(refresh ? source.markdown : current.markdown);
    const content = utf8.encode(current.markdown);
    // Stage the new digest until every archive check and compression succeed.
    const manifest = { ...this._manifest.toObject() };
    if (refresh || add) {
      current.id = await computeChecksum(content, current.id?.split(":")[0]);
      manifest.document = { ...manifest.document, content_id: current.id };
    }

    const files = new Map(this._assets);
    if (this._versions.length > 0) {
      const versionsData: VersionHistory = {
        schema_version: "1.0.0",
        current_version: this._manifest.version,
        versions: this._versions,
      };
      files.set("history/versions.json", utf8.encode(JSON.stringify(versionsData, null, 2)));
    }
    const annotationsPath = "annotations/annotations.json";
    if (this._annotations.length > 0 || files.has(annotationsPath)) {
      const annotationsData: AnnotationsFile = {
        schema_version: "1.0.0",
        "@context": "http://www.w3.org/ns/anno.jsonld",
        annotations: this._annotations,
      };
      files.set(annotationsPath, utf8.encode(JSON.stringify(annotationsData, null, 2)));
    }

    // §10.2 orders local headers, including nested Markdown entries. JSZip
    // would otherwise insert parent directory records before those entries.
    const zip = new JSZip();
    if (files.has(this._manifest.entryPoint)) throw new Error("Duplicate primary entry point");
    files.set(this._manifest.entryPoint, content);
    files.set("manifest.json", utf8.encode(JSON.stringify(manifest, null, 2)));
    const members = orderedMembers(manifest, [...files].map(([name, bytes]) => ({
      name, size: bytes.length, bytes,
    })));
    const violations = archiveErrors(manifest, members);
    if (violations.length) throw new Error(violations.join(", "));
    // Keep integer-like root filenames in the specified local header order.
    zip.files = new Proxy(zip.files, { ownKeys: () => members.map(member => member.name) });
    for (const { name, bytes } of members) {
      zip.file(name, bytes, { createFolders: false });
    }

    // Generate the ZIP file
    const result = await zip.generateAsync({
      type: "blob",
      compression: "DEFLATE",
      compressionOptions: {
        level: options.compressionLevel ?? 6,
      },
      mimeType: MDZ_MIME_TYPE,
    });
    if (refresh || add) this._manifest.toObject().document.content_id = current.id;
    this._contentSource = current;
    return result;
  }

  /**
   * Saves the document and returns as ArrayBuffer.
   *
   * @param options - Save options
   * @returns ArrayBuffer containing the MDZ file
   */
  async saveAsArrayBuffer(options: SaveOptions = {}): Promise<ArrayBuffer> {
    const blob = await this.save(options);
    return await blob.arrayBuffer();
  }

  /**
   * Saves the document and returns as Uint8Array.
   *
   * @param options - Save options
   * @returns Uint8Array containing the MDZ file
   */
  async saveAsUint8Array(options: SaveOptions = {}): Promise<Uint8Array> {
    const buffer = await this.saveAsArrayBuffer(options);
    return new Uint8Array(buffer);
  }

  /**
   * Removed: `toHTML` was a dev-only stub that wrapped raw markdown
   * in a `<pre>`. The `<mdz-viewer>` web component (Phase 2.1
   * shipped 2026 Q2) is the production renderer. Code that called
   * `toHTML` should call `renderMarkdown(content)` from
   * `@mdz-format/viewer` instead.
   *
   * This stub remains for one release cycle so callers see a clear
   * runtime error pointing them at the replacement; it will be
   * deleted entirely on 2027-01-01.
   *
   * @deprecated Removed 2026-04-25 — call sites must migrate to
   * `renderMarkdown` from `@mdz-format/viewer`.
   * @throws {Error} always
   */
  toHTML(_options: HTMLExportOptions = {}): string {
    throw new Error(
      "MDZDocument.toHTML was removed on 2026-04-25. The replacement is " +
        "`renderMarkdown(content)` from `@mdz-format/viewer` — same input, " +
        "production-grade output via the <mdz-viewer> sanitizer pipeline. " +
        "See ROADMAP.md Phase 4.6.4.",
    );
  }

  // `basicMarkdownToHTML` and `escapeHTML` were the toy renderer's
  // private helpers; both removed alongside `toHTML` on 2026-04-25.
  // Production callers use `renderMarkdown` from `@mdz-format/viewer`,
  // whose internal escape pass + sanitizer handle this safely.

  // --------------------------------------------------------------------------
  // Utility Methods
  // --------------------------------------------------------------------------

  /**
   * Creates a clone of this document.
   *
   * @returns A new MDZDocument with the same content
   */
  clone(): MDZDocument {
    const doc = new MDZDocument();
    doc._manifest = MDZManifest.fromObject(
      JSON.parse(JSON.stringify(this._manifest.toObject()))
    );
    doc._protectedLegacy = this._protectedLegacy;
    doc._sourceManifest = this._sourceManifest;
    doc._contentSource = this._contentSource;
    doc._content = this._content;
    doc._assets = new Map(this._assets);
    doc._versions = JSON.parse(JSON.stringify(this._versions));
    doc._annotations = JSON.parse(JSON.stringify(this._annotations));
    return doc;
  }

  /**
   * Gets statistics about the document.
   *
   * @returns Document statistics
   */
  getStatistics(): {
    contentLength: number;
    wordCount: number;
    assetCount: number;
    totalAssetSize: number;
    versionCount: number;
    annotationCount: number;
  } {
    const wordCount = this._content
      .split(/\s+/)
      .filter((w) => w.length > 0).length;

    let totalAssetSize = 0;
    for (const data of this._assets.values()) {
      totalAssetSize += data.length;
    }

    return {
      contentLength: this._content.length,
      wordCount,
      assetCount: this._assets.size,
      totalAssetSize,
      versionCount: this._versions.length,
      annotationCount: this._annotations.length,
    };
  }
}
