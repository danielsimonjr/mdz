import type { ArchiveMember } from "./archive.js";
export function builtinProfile(name: string): Record<string, unknown> | undefined;
export function profileErrors(input: unknown): string[];
export const MATHTS_WORKBOOK: Readonly<{
  id: string;
  source: string;
  maxBytes: number;
  maxManifestBytes: number;
}>;
/** Structural checks only. Supply the original manifest and members in local order. */
export function mathTSWorkbookErrors(
  manifest: unknown, members: readonly ArchiveMember[], archiveSize: number
): string[];
