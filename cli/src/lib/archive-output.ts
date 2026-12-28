import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { MATHTS_WORKBOOK } from '@mdz-format/validation/profiles';
import { manifestErrors } from '@mdz-format/validation';
import { archiveErrors, byHashDigest, contentFiles, digestHex, orderedMembers, parseManifest, validArchivePath } from '@mdz-format/validation/archive';

export function requireEditable(file: string, manifest: Record<string, unknown> | null) {
    const document = manifest?.document as { profile?: unknown } | undefined;
    if (document?.profile === MATHTS_WORKBOOK.id) {
        throw new Error('MathTS workbook distributions are read-only. Edit the .mtsw source and export a new archive.');
    }
    if (/\.mdx$/i.test(file) || /\.mdx$/i.test(fs.realpathSync(file)) ||
        (manifest && Object.hasOwn(manifest, 'mdx_version'))) {
        throw new Error('Legacy archives are read-only. Save a new copy with ' +
            'mdz convert <input> -o <new-name.mdz> and edit that copy.');
    }
}

export function requireMdzOutput(file: string) {
    if (path.extname(file).toLowerCase() !== '.mdz') {
        throw new Error('Choose an output filename ending in .mdz.');
    }
}

/** AdmZip exposes central-directory order, which can differ from §10.2. */
export function localMembers(entries: AdmZip.IZipEntry[]) {
    const names = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    return entries.map(entry => {
        const name = names.decode(entry.rawEntryName);
        const { size, offset, method, encrypted } = entry.header;
        if (name !== entry.entryName) throw new Error(`Inconsistent ZIP entry name: ${name}`);
        if (encrypted) throw new Error(`Encrypted ZIP entry: ${name}`);
        if (![0, 8].includes(method)) throw new Error(`Unsupported ZIP compression method ${method}: ${name}`);
        return { name, size, offset };
    }).sort((a, b) => a.offset - b.offset);
}

/** Apply the streaming order to every write, including edits of older archives. */
export function archiveBytes(zip: AdmZip): Buffer {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const manifestEntry = zip.getEntry('manifest.json');
    if (!manifestEntry) throw new Error('Missing manifest.json');
    const manifest = parseManifest(manifestEntry.getData());
    const members = orderedMembers(manifest, zip.getEntries().map(entry => ({
        entry, name: entry.entryName, size: entry.header.size,
    })));
    if (!/^1\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?$/.test(String(manifest.mdz_version))) {
        const issues = manifestErrors(manifest);
        if (issues.length) throw new Error('Invalid MDZ manifest: ' + issues.join('; '));
        const errors = archiveErrors(manifest, members);
        if (errors.length) throw new Error(errors.join('; '));
        for (const { path } of contentFiles(manifest)) decoder.decode(zip.readFile(path));
    }
    const ordered = new AdmZip({ noSort: true });
    for (const { name, entry } of members) {
        if (!validArchivePath(name)) throw new Error(`Invalid archive path: ${name}`);
        const bytes = entry.getData();
        const digest = byHashDigest(name);
        if (digest) {
            const [algorithm, expected] = digest.split(':');
            if (digestHex(algorithm, bytes) !== expected) throw new Error(`Content-addressed file mismatch: ${name}`);
        }
        const added = ordered.addFile(name, bytes, entry.comment, entry.attr);
        if (added.entryName !== name) throw new Error(`Cannot preserve archive path: ${name}`);
    }
    return ordered.toBuffer();
}

// Exclusive creation protects existing archives even if another writer
// creates the destination between argument parsing and compression.
export function writeNewArchive(zip: AdmZip, output: string) {
    requireMdzOutput(output);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    try {
        fs.writeFileSync(output, archiveBytes(zip), { flag: 'wx' });
    } catch (error) {
        if (error.code === 'EEXIST') {
            throw new Error(`Output already exists: ${output}. Choose a new .mdz filename.`);
        }
        throw error;
    }
}
