/**
 * `mdz snapshot` — manage delta-encoded version history
 * (Phase 4.5.2 / spec: `spec/extensions/delta-snapshots-v1.md`).
 *
 * Subcommands:
 *   - `view <file> <version>`  Reconstruct and print version
 *                              `<version>` from the archive's
 *                              delta chain.
 *   - `create <file> --version <v> [--parent <p>] [--message <m>]`
 *                              Add a new snapshot. Reads the
 *                              archive's primary entry point,
 *                              compares against `--parent`'s
 *                              reconstructed content, writes the
 *                              unified-diff patch + updates
 *                              `index.json`.
 *   - `list <file>`            List all versions in the archive's
 *                              chains.
 *
 * The archive is rewritten in-place using AdmZip — same pattern as
 * `mdz edit`. Read-only commands (view, list) don't touch disk.
 */

'use strict';

import fs from 'fs';
import { archiveBytes, requireEditable } from '../lib/archive-output.js';
import { digestHex, parseManifest, validArchivePath } from '@mdz-format/validation/archive';
import { canonicalManifest } from '../lib/manifest.js';
import path from 'path';
import chalk from 'chalk';
import AdmZip from 'adm-zip';
import {
  parseIndex,
  resolveVersion,
  applyUnifiedDiff,
  generateUnifiedDiff,
  shouldStartNewChain,
  addDeltaToIndex,
  SnapshotError,
} from '../lib/snapshots.js';

const INDEX_PATH = 'history/snapshots/index.json';

function loadArchive(file, editing = false) {
  const filePath = path.resolve(file);
  if (!fs.existsSync(filePath)) {
    console.error(chalk.red(`File not found: ${filePath}`));
    process.exit(1);
  }
  const zip = new AdmZip(filePath, { noSort: true });
  const data = zip.readFile('manifest.json');
  const raw = data === null ? null : parseManifest(data);
  const manifest = raw === null ? null : canonicalManifest(raw);
  if (editing) {
    try {
      requireEditable(filePath, raw);
    } catch (error) {
      console.error(chalk.red(error.message));
      process.exit(1);
    }
  }
  return { filePath, zip, manifest };
}

function readEntryText(zip, entryPath) {
  const entry = zip.getEntry(entryPath);
  if (!entry) return null;
  return entry.getData().toString('utf-8');
}

function loadIndex(zip) {
  const raw = readEntryText(zip, INDEX_PATH);
  if (!raw) return null;
  return parseIndex(raw);
}

function reconstruct(zip, index, version) {
  const resolved = resolveVersion(index, version);
  let content = readEntryText(zip, resolved.chain.base);
  if (content == null) {
    throw new SnapshotError(`base file '${resolved.chain.base}' not found in archive`, version);
  }
  for (const delta of resolved.applyOrder) {
    const patch = readEntryText(zip, delta.patch);
    if (patch == null) {
      throw new SnapshotError(`patch '${delta.patch}' not found in archive`, delta.version);
    }
    content = applyUnifiedDiff(content, patch, delta.version);
  }
  return content;
}

// ---------------------------------------------------------------------------
// Subcommands
// ---------------------------------------------------------------------------

function viewSubcommand(file, version) {
  const { zip } = loadArchive(file);
  const index = loadIndex(zip);
  if (!index) {
    console.error(chalk.red('Archive does not declare delta-snapshots-v1; no history/snapshots/index.json found.'));
    process.exit(1);
  }
  try {
    const content = reconstruct(zip, index, version);
    process.stdout.write(content);
  } catch (e) {
    if (e instanceof SnapshotError) {
      console.error(chalk.red(`snapshot error (version ${e.version || '?'}): ${e.message}`));
      process.exit(1);
    }
    throw e;
  }
}

/** Roll back a failed export without removing pre-existing files or links.
 * Record each new file before writing so even a partial write is covered. */
function writeSnapshotFiles(outputs: { file: string; data: string }[]) {
  const created: { file: string; stat: fs.BigIntStats }[] = [];
  try {
    for (const { file, data } of outputs) {
      const fd = fs.openSync(file, 'wx');
      try {
        created.push({ file, stat: fs.fstatSync(fd, { bigint: true }) });
        fs.writeFileSync(fd, data);
      } finally {
        fs.closeSync(fd);
      }
    }
  } catch (error) {
    for (const { file, stat } of created) {
      try {
        const current = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
        if (current?.dev === stat.dev && current.ino === stat.ino) fs.unlinkSync(file);
      } catch (cleanupError) {
        console.error(chalk.yellow(`Could not remove incomplete export ${file}: ${cleanupError.message}`));
      }
    }
    throw error;
  }
}

/**
 * `mdz snapshot export` — extract a specific version's content out
 * of the chain to a standalone file (Phase 4.6.9). Pairs with
 * `view` (which prints to stdout); `export` writes to disk and
 * optionally bundles the version-specific manifest.
 *
 * Usage:
 *   mdz snapshot export <archive> <version> -o <outfile>
 *   mdz snapshot export <archive> <version> -o <outfile> --with-manifest
 *
 * `--with-manifest` writes the manifest alongside the content
 * file (`<outfile>` for content + `<outfile>.manifest.json` for
 * the manifest, with `mdz_version` carried through and
 * `document.modified` set to the snapshot's reconstruction time
 * if the source manifest doesn't pin one for this version).
 */
function exportSubcommand(file, version, options) {
  if (!options.output) {
    console.error(chalk.red('--output / -o is required (the path to write the reconstructed content)'));
    process.exit(1);
  }
  const { zip, manifest } = loadArchive(file);
  const index = loadIndex(zip);
  if (!index) {
    console.error(chalk.red('Archive does not declare delta-snapshots-v1; no history/snapshots/index.json found.'));
    process.exit(1);
  }
  let content;
  try {
    content = reconstruct(zip, index, version);
  } catch (e) {
    if (e instanceof SnapshotError) {
      console.error(chalk.red(`snapshot error (version ${e.version || '?'}): ${e.message}`));
      process.exit(1);
    }
    throw e;
  }
  const outPath = path.resolve(options.output);
  const outputs = [{ file: outPath, data: content }];

  if (options.withManifest) {
    // Project the archive's manifest down to a version-specific
    // shape: same mdz_version + document.id, but document.modified
    // pinned to "now" (the moment the snapshot was extracted) and
    // document.title suffixed with the version tag so a downstream
    // reader can tell which slice this is.
    if (!manifest) {
      throw new Error('manifest.json missing from archive — cannot export --with-manifest');
    }
    const projected: Record<string, any> = {
      ...manifest,
      document: {
        ...(manifest.document || {}),
        title: `${(manifest.document && manifest.document.title) || 'Untitled'} (${version})`,
        modified: new Date().toISOString().replace(/\.\d{3}/, ''),
        version,
      },
    };
    // A historical export is a version of the same document, not a fork.
    // Retain its provenance, but never carry proof of a different revision.
    if (projected.document.content_id) {
      const algorithm = projected.document.content_id.split(':')[0];
      projected.document.content_id = algorithm + ':' + digestHex(algorithm, Buffer.from(content, 'utf-8'));
    }
    if (projected.security) {
      const { signature, signatures, integrity, ...permissions } = projected.security;
      projected.security = permissions;
    }
    outputs.push({ file: `${outPath}.manifest.json`, data: JSON.stringify(projected, null, 2) });
  }
  writeSnapshotFiles(outputs);
  for (const { file, data } of outputs) {
    console.log(chalk.green(`✓ wrote ${path.basename(file)} (${Buffer.byteLength(data)} bytes)`));
  }
}

function listSubcommand(file) {
  const { zip } = loadArchive(file);
  const index = loadIndex(zip);
  if (!index) {
    console.error(chalk.yellow('Archive does not declare delta-snapshots-v1.'));
    process.exit(0);
  }
  for (const chain of index.chains) {
    console.log(chalk.cyan(`Chain rooted at ${chain.base_version} (${chain.base})`));
    console.log(`  ${chalk.gray('●')} ${chain.base_version} ${chalk.gray('(base)')}`);
    let parent = chain.base_version;
    for (const d of chain.deltas) {
      const arrow = d.parent === parent ? '└─' : `└─[from ${d.parent}]`;
      console.log(`  ${arrow} ${d.version} ${chalk.gray(d.patch)}`);
      parent = d.version;
    }
  }
}

function createSubcommand(file, options) {
  const newVersion = options.version;
  if (!newVersion) {
    console.error(chalk.red('--version is required (the version label this snapshot will receive)'));
    process.exit(1);
  }
  if (newVersion.includes('/') || !validArchivePath(`history/snapshots/deltas/v${newVersion}.patch`)) {
    throw new Error('The version label must fit in a single archive filename.');
  }
  const { filePath, zip, manifest } = loadArchive(file, true);
  const index = loadIndex(zip);
  if (index && findChainOf(index, newVersion)) throw new Error(`Snapshot already exists: ${newVersion}`);
  const entryPoint = manifest?.content?.entry_point || 'document.md';
  const docContent = readEntryText(zip, entryPoint);
  if (docContent == null) {
    console.error(chalk.red(`archive missing '${entryPoint}' — nothing to snapshot`));
    process.exit(1);
  }

  // First snapshot ever in this archive: seed a base chain.
  if (!index) {
    const basePath = `history/snapshots/base/v${newVersion}.md`;
    const newIndex = {
      schema_version: '1.0.0',
      extension: 'delta-snapshots-v1',
      chains: [{ base: basePath, base_version: newVersion, deltas: [] }],
    };
    zip.addFile(basePath, Buffer.from(docContent, 'utf-8'));
    zip.addFile(INDEX_PATH, Buffer.from(JSON.stringify(newIndex, null, 2), 'utf-8'));
    fs.writeFileSync(filePath, archiveBytes(zip));
    console.log(chalk.green(`✓ seeded base chain at ${newVersion} → ${basePath}`));
    return;
  }

  // Subsequent snapshot: reconstruct parent and diff against current document.
  const parentVersion = options.parent || pickLatestVersion(index);
  if (parentVersion.includes('/') || !validArchivePath(`history/snapshots/base/v${parentVersion}.md`)) {
    throw new Error('Invalid parent version label.');
  }
  let parentContent;
  try {
    parentContent = reconstruct(zip, index, parentVersion);
  } catch (e) {
    console.error(chalk.red(`cannot reconstruct parent '${parentVersion}': ${e.message}`));
    process.exit(1);
  }

  const patchPath = `history/snapshots/deltas/v${newVersion}.patch`;
  const oldLabel = `v${parentVersion}.md`;
  const newLabel = `v${newVersion}.md`;
  const patch = generateUnifiedDiff(parentContent, docContent, oldLabel, newLabel);

  // Spec: round-trip the patch before writing it.
  const roundTripped = applyUnifiedDiff(parentContent, patch, newVersion);
  if (roundTripped !== docContent) {
    console.error(chalk.red(
      `internal error: generated patch does not round-trip (parent=${parentVersion}, new=${newVersion}). Aborting.`,
    ));
    process.exit(1);
  }

  // Decide chain placement.
  const chainOfParent = findChainOf(index, parentVersion);
  const depth = chainOfParent ? chainOfParent.deltas.length : 0;
  const startNew = shouldStartNewChain(parentContent, patch, depth);
  let updatedIndex;
  if (startNew) {
    const newBasePath = `history/snapshots/base/v${parentVersion}.md`;
    zip.addFile(newBasePath, Buffer.from(parentContent, 'utf-8'));
    updatedIndex = addDeltaToIndex(index, {
      version: newVersion,
      parent: parentVersion,
      patchPath,
      startNewChain: true,
      newBaseVersion: parentVersion,
      newBasePath,
    });
  } else {
    updatedIndex = addDeltaToIndex(index, {
      version: newVersion,
      parent: parentVersion,
      patchPath,
      startNewChain: false,
    });
  }

  zip.addFile(patchPath, Buffer.from(patch, 'utf-8'));
  // Re-write index — AdmZip's addFile replaces if present.
  zip.deleteFile(INDEX_PATH);
  zip.addFile(INDEX_PATH, Buffer.from(JSON.stringify(updatedIndex, null, 2), 'utf-8'));
  fs.writeFileSync(filePath, archiveBytes(zip));

  const verdict = startNew ? chalk.yellow('new chain') : chalk.green('appended');
  console.log(`✓ snapshot ${newVersion} ${verdict} (parent ${parentVersion}; patch ${patch.length} B)`);
  if (options.message) console.log(chalk.gray(`  ${options.message}`));
}

function findChainOf(index, version) {
  for (const chain of index.chains) {
    if (chain.base_version === version) return chain;
    if (chain.deltas.some((d) => d.version === version)) return chain;
  }
  return null;
}

function pickLatestVersion(index) {
  // Use the last delta of the last chain — appropriate default for
  // typical linear history. Authors with branching chains can
  // override via --parent.
  const lastChain = index.chains[index.chains.length - 1];
  if (lastChain.deltas.length === 0) return lastChain.base_version;
  return lastChain.deltas[lastChain.deltas.length - 1].version;
}

export {
  viewSubcommand,
  exportSubcommand,
  listSubcommand,
  createSubcommand,
};
