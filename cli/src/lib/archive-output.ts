import fs from 'node:fs';
import path from 'node:path';
import type AdmZip from 'adm-zip';

export function requireEditable(file: string, manifest: Record<string, unknown> | null) {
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

// Exclusive creation protects existing archives even if another writer
// creates the destination between argument parsing and compression.
export function writeNewArchive(zip: AdmZip, output: string) {
    requireMdzOutput(output);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    try {
        fs.writeFileSync(output, zip.toBuffer(), { flag: 'wx' });
    } catch (error) {
        if (error.code === 'EEXIST') {
            throw new Error(`Output already exists: ${output}. Choose a new .mdz filename.`);
        }
        throw error;
    }
}
