import { crc32 } from 'node:zlib';
import type AdmZip from 'adm-zip';
import { MATHTS_WORKBOOK } from '@mdz-format/validation/profiles';

// Before profile discovery there is no format-specific limit to consult.
const MAX_MANIFEST_BYTES = 8 * 1024 * 1024;

export function readManifestBytes(entry: AdmZip.IZipEntry, workbook = false): Buffer {
    if (entry.header.size > (workbook ? MATHTS_WORKBOOK.maxManifestBytes : MAX_MANIFEST_BYTES)) {
        throw new Error(workbook ? 'MathTS workbook manifest exceeds 64 KiB' : 'Manifest exceeds 8 MiB');
    }
    return checkedEntryBytes(entry);
}

/** Call after checking declared size against the applicable member budget.
 * adm-zip 0.6 caps DEFLATE output at the declared size. For STORE it copies
 * the compressed extent directly, so check that extent before getData().
 * adm-zip normally verifies the local CRC. Check the directory CRC too. */
export function checkedEntryBytes(entry: AdmZip.IZipEntry): Buffer {
    const { method, compressedSize, size, crc } = entry.header;
    if (method === 0 && compressedSize !== size) {
        throw new Error('Invalid stored size for ' + entry.entryName);
    }
    const bytes = entry.getData();
    if (bytes.length !== size || crc32(bytes) !== crc) {
        throw new Error('Uncompressed size or CRC mismatch for ' + entry.entryName);
    }
    return bytes;
}
