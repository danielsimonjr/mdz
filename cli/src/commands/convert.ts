import AdmZip from 'adm-zip';
import { parseManifest } from '@mdz-format/validation/archive';
import { canonicalManifest } from '../lib/manifest.js';
import { writeNewArchive } from '../lib/archive-output.js';

// Rename only the annotation fields defined in the compatibility spec.
// IDs, selectors, reply bodies and arbitrary extension properties are opaque.
function canonicalAnnotations(bytes: Buffer): Buffer {
    const data = JSON.parse(bytes.toString('utf8'));
    if (!Array.isArray(data?.annotations)) {
        throw new Error('Expected an annotations array in annotations/annotations.json');
    }
    let changed = false;
    for (const [index, annotation] of data.annotations.entries()) {
        if (!annotation || typeof annotation !== 'object' || Array.isArray(annotation)) {
            throw new Error(`Expected an object at annotations[${index}]`);
        }
        for (const field of ['status', 'replies']) {
            const oldKey = `mdx:${field}`;
            const newKey = `mdz:${field}`;
            if (!Object.hasOwn(annotation, oldKey)) continue;
            if (Object.hasOwn(annotation, newKey)) {
                throw new Error(`Ambiguous annotations[${index}]: both ${oldKey} and ${newKey}`);
            }
            annotation[newKey] = annotation[oldKey];
            delete annotation[oldKey];
            changed = true;
        }
    }
    return changed ? Buffer.from(JSON.stringify(data, null, 2)) : bytes;
}

export default function convertCommand(file: string, options: { output: string }) {
    try {
        const zip = new AdmZip(file);
        const entry = zip.getEntry('manifest.json');
        if (!entry) throw new Error('Missing manifest.json');
        const source = parseManifest(entry.getData());
        const manifest = canonicalManifest(source);
        if (!manifest.mdz_version) throw new Error('Missing mdz_version');
        const security = manifest.security;
        if (zip.getEntry('security/signatures.json') || security?.signature ||
            security?.signatures?.length || security?.integrity?.manifest_checksum) {
            throw new Error('Conversion could invalidate a signature or manifest checksum. Reissue the document with its original authoring tool.');
        }

        // Legacy writers often sorted assets before the manifest. Always
        // emit the manifest first, even when the source used another order.
        const copy = new AdmZip({ noSort: true });
        copy.addFile('manifest.json', manifest === source
            ? entry.getData() : Buffer.from(JSON.stringify(manifest, null, 2)));
        for (const member of zip.getEntries()) {
            if (member.entryName === 'manifest.json') continue;
            const bytes = member.entryName === 'annotations/annotations.json'
                ? canonicalAnnotations(member.getData()) : member.getData();
            const added = copy.addFile(member.entryName, bytes, member.comment, member.attr);
            if (added.entryName !== member.entryName) {
                throw new Error(`Cannot preserve archive path: ${member.entryName}`);
            }
        }
        writeNewArchive(copy, options.output);
        console.log(`Saved MDZ copy: ${options.output}`);
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
