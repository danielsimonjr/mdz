import fs from 'node:fs';
import { crc32 } from 'node:zlib';
import type AdmZip from 'adm-zip';
import { MATHTS_WORKBOOK } from '@mdz-format/validation/profiles';

// Before profile discovery there is no format-specific limit to consult.
const MAX_ARCHIVE_BYTES = 512 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 8 * 1024 * 1024;

/** AdmZip reads a path in full. Check one descriptor before allocating, then
 * read only that extent, even if the file grows or its name is replaced. */
export function readArchiveBytes(file: string, workbook = false): Buffer {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile()) throw new Error('Expected a regular archive file');
        if (stat.size > (workbook ? MATHTS_WORKBOOK.maxBytes : MAX_ARCHIVE_BYTES)) {
            throw new Error(workbook ? 'MathTS workbook ZIP exceeds 32 MiB' : 'ZIP exceeds 512 MiB');
        }
        const bytes = Buffer.alloc(stat.size);
        let offset = 0;
        while (offset < bytes.length) {
            const count = fs.readSync(fd, bytes, offset, bytes.length - offset, null);
            if (!count) throw new Error('Archive truncated during read');
            offset += count;
        }
        if (fs.readSync(fd, Buffer.alloc(1), 0, 1, null)) throw new Error('Archive grew during read');
        return bytes;
    } finally {
        fs.closeSync(fd);
    }
}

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
