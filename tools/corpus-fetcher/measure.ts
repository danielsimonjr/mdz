/** Evaluate the CLI snapshot writer on adjacent revisions of the same paper. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AdmZip from 'adm-zip';
import {
    applyUnifiedDiff, generateUnifiedDiff, NEW_CHAIN_THRESHOLD, shouldStartNewChain
} from '../../cli/src/lib/snapshots.js';

const [report, directory] = process.argv.slice(2);
if (!report || !directory) throw Error('usage: bun measure.ts report.json converted-directory');

const versions = new Map<string, string>();
for (const row of JSON.parse(readFileSync(report, 'utf8'))) {
    if (!row.succeeded) continue;
    const id = row.arxiv_id;
    if (!/^\d{4}\.\d{4,5}v[1-9]\d*$/.test(id) || versions.has(id)) {
        throw Error(`Invalid or duplicate paper revision: ${id}`);
    }
    const zip = new AdmZip(join(directory, id, id + '.mdz'));
    const manifest = JSON.parse(zip.readAsText('manifest.json'));
    if (manifest.custom?.import_source?.arxiv_id !== id || !zip.getEntry('document.md')) {
        throw Error(`Unexpected archive contents for ${id}`);
    }
    versions.set(id, zip.readAsText('document.md'));
}

const pairs = [];
for (const [id, current] of versions) {
    const [paper, revision] = id.split('v');
    const parent = paper + 'v' + (Number(revision) - 1);
    const previous = versions.get(parent);
    if (previous === undefined) continue;
    const patch = generateUnifiedDiff(previous, current, parent + '.md', id + '.md');
    if (applyUnifiedDiff(previous, patch, id) !== current) {
        throw Error(`Patch does not reconstruct ${id}`);
    }
    // Evaluate size in isolation, independent of the chain-depth limit.
    const full = shouldStartNewChain(previous, patch, 0);
    pairs.push({
        parent, id, parentBytes: Buffer.byteLength(previous),
        fullBytes: Buffer.byteLength(current), patchBytes: Buffer.byteLength(patch),
        strategy: full ? 'full' : 'delta'
    });
}
if (!pairs.length) throw Error('No consecutive successful revisions of the same paper');
console.log(JSON.stringify({
    threshold: NEW_CHAIN_THRESHOLD,
    papers: new Set(pairs.map(row => row.id.split('v')[0])).size,
    revisions: versions.size,
    comparisons: pairs.length,
    deltas: pairs.filter(row => row.strategy === 'delta').length,
    fullBytes: pairs.reduce((n, row) => n + row.fullBytes, 0),
    selectedBytes: pairs.reduce((n, row) => n + (row.strategy === 'delta' ? row.patchBytes : row.fullBytes), 0),
    pairs
}, null, 2));
