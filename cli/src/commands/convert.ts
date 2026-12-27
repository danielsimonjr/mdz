import AdmZip from 'adm-zip';
import { canonicalManifest } from '../lib/manifest.js';
import { writeNewArchive } from '../lib/archive-output.js';

export default function convertCommand(file: string, options: { output: string }) {
    try {
        const zip = new AdmZip(file);
        const entry = zip.getEntry('manifest.json');
        if (!entry) throw new Error('Missing manifest.json');
        const source = JSON.parse(entry.getData().toString('utf8'));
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
            const added = copy.addFile(member.entryName, member.getData(), member.comment, member.attr);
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
