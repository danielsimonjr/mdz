export function manifestChecksumBytes(manifest: Record<string, unknown>): Uint8Array;
export function digestHex(algorithm: string, bytes: Uint8Array): string;
export function parseManifest(bytes: Uint8Array): Record<string, unknown>;
export interface ArchiveMember {
  name: string;
  /** Uncompressed byte length. */
  size: number;
}
export interface AssetReference {
  category: string;
  kind: "asset" | "variants" | "locales" | "captions";
  asset: {
    path: string;
    size_bytes?: number;
    mime_type?: string;
    content_hash?: string;
    checksum?: string;
    alt_text?: string;
  };
}
export function byHashDigest(path: string): string | null;
export function validArchivePath(path: unknown): path is string;
export function contentFiles(manifest: unknown): { path: string; locale: string | null }[];
export function supportFiles(manifest: unknown): { path: string; field: string }[];
export function assetFiles(manifest: unknown): AssetReference[];
export function orderedMembers<T extends ArchiveMember>(manifest: unknown, members: readonly T[]): T[];
/** Pass members in ZIP local-header order. */
export function archiveErrors(manifest: unknown, members: readonly ArchiveMember[], checkOrder?: boolean): string[];
