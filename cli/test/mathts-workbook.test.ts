import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { linkSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import AdmZip from 'adm-zip';
import { digestHex } from '@mdz-format/validation/archive';
import { MATHTS_WORKBOOK } from '@mdz-format/validation/profiles';
import validateCommand, { MDZValidator } from '../src/commands/validate.js';
import { checkedEntryBytes, readManifestBytes } from '../src/lib/archive-input.js';

const fixture = join(import.meta.dir, '../../examples/v2/mathts-workbook.mdz');
const cli = join(import.meta.dir, '../src/index.ts');

test('validate and verify reject oversized archives before opening the ZIP', { timeout: 30000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mdz-archive-limit-'));
    try {
        const file = join(dir, 'large.mdz');
        writeFileSync(file, '');
        // Use sparse files with no ZIP signature. A ZIP parser would reject
        // them for a different reason if reached before the budget check.
        truncateSync(file, MATHTS_WORKBOOK.maxBytes + 1);
        const explicit = await new MDZValidator(file).validate(MATHTS_WORKBOOK);
        assert.match(explicit.errors[0].message, /MathTS workbook ZIP exceeds 32 MiB/);
        truncateSync(file, 512 * 1024 * 1024 + 1);
        const detected = await new MDZValidator(file).validate();
        assert.match(detected.errors[0].message, /ZIP exceeds 512 MiB/);
        const verify = spawnSync(process.execPath, [cli, 'verify', file], { encoding: 'utf8' });
        assert.equal(verify.status, 1);
        assert.match(verify.stderr, /ZIP exceeds 512 MiB/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('manifest discovery and STORE size guards run before fetching content', () => {
    const entry = new AdmZip(fixture).getEntry('manifest.json');
    entry.getData = () => assert.fail('over-budget member was read');
    entry.header.size = 8 * 1024 * 1024 + 1;
    assert.throws(() => readManifestBytes(entry), /exceeds 8 MiB/);
    entry.header.size = MATHTS_WORKBOOK.maxManifestBytes + 1;
    assert.throws(() => readManifestBytes(entry, true), /exceeds 64 KiB/);
    entry.header.method = 0;
    entry.header.compressedSize = entry.header.size + 1;
    assert.throws(() => checkedEntryBytes(entry), /Invalid stored size/);
});

test('discovery limits the manifest before parsing and tightens the limit after detecting a workbook', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mdz-discovery-'));
    try {
        const archive = join(dir, 'input.mdz');
        const bytes = readFileSync(fixture);
        const central = bytes.readUInt32LE(bytes.length - 6);
        bytes.writeUInt32LE(8 * 1024 * 1024 + 1, central + 24);
        writeFileSync(archive, bytes);
        const rejected = await new MDZValidator(archive).validate();
        assert.match(rejected.errors[0].message, /exceeds 8 MiB/);

        const zip = new AdmZip(fixture, { noSort: true });
        const manifest = zip.readAsText('manifest.json').padEnd(MATHTS_WORKBOOK.maxManifestBytes + 1);
        zip.updateFile('manifest.json', Buffer.from(manifest));
        zip.writeZip(archive);
        const explicit = await new MDZValidator(archive).validate(MATHTS_WORKBOOK);
        assert.match(explicit.errors[0].message, /exceeds 64 KiB/);
        const detected = await new MDZValidator(archive).validate();
        assert.match(detected.errors[0].message, /manifest.json.*65536/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('every workbook member rejects understated DEFLATE sizes and bad directory CRCs', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mdz-budget-'));
    try {
        const archive = join(dir, 'input.mdz');
        const original = readFileSync(fixture);
        let offset = original.readUInt32LE(original.length - 6);
        for (const entry of new AdmZip(original).getEntries()) {
            assert.equal(original.readUInt32LE(offset), 0x02014b50);
            assert.equal(entry.header.method, 8);
            // The raw DEFLATE stream must stop at the declared size.
            entry.header.size--;
            assert.throws(() => checkedEntryBytes(entry));

            const tampered = Buffer.from(original);
            tampered[offset + 16] ^= 1;
            writeFileSync(archive, tampered);
            const result = await new MDZValidator(archive).validate();
            assert.equal(result.valid, false, entry.entryName);
            assert.match(JSON.stringify(result.errors), /CRC/);
            offset += entry.header.centralHeaderSize;
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('automatic and explicit workbook checks warn that digests cannot authenticate the author', async () => {
    for (const profile of [undefined, MATHTS_WORKBOOK]) {
        const result = await new MDZValidator(fixture).validate(profile);
        assert.equal(result.valid, true);
        assert.ok(result.warnings.some(w => /unsigned.*do not authenticate its author/.test(w.message)));
    }
});

test('workbook accessibility reports require a new file and never replace the source or a link', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mdz-sidecar-'));
    try {
        const input = join(dir, 'input.mdz');
        const bytes = readFileSync(fixture);
        writeFileSync(input, bytes);
        const hardlink = join(dir, 'other.json');
        const sidecar = input + '.a11y.json';
        linkSync(input, hardlink);
        symlinkSync(input, sidecar);
        for (const a11yReport of [input, hardlink, true]) {
            await assert.rejects(validateCommand(input, { noExit: true, a11yReport }), /EEXIST/);
            assert.deepEqual(readFileSync(input), bytes);
        }
        const output = join(dir, 'report.json');
        await validateCommand(input, { noExit: true, a11yReport: output });
        assert.equal(JSON.parse(readFileSync(output, 'utf8')).tool, 'mdz validate --a11y-report');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('MathTS workbook source must be UTF-8 even when its hash matches', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mdz-encoding-'));
    try {
        const archive = join(dir, 'input.mdz');
        const zip = new AdmZip(fixture, { noSort: true });
        const m = JSON.parse(zip.readAsText('manifest.json'));
        const bytes = Buffer.from([0xff]);
        m.assets.data[0].size_bytes = bytes.length;
        m.assets.data[0].content_hash = 'sha256:' + digestHex('sha256', bytes);
        zip.updateFile(MATHTS_WORKBOOK.source, bytes);
        zip.updateFile('manifest.json', Buffer.from(JSON.stringify(m)));
        zip.writeZip(archive);
        const result = await new MDZValidator(archive).validate();
        assert.ok(result.errors.some(e => e.message.includes('Expected valid UTF-8 in assets/data/workbook.mtsw')));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('generic edits and snapshots cannot silently invalidate MathTS distributions', { timeout: 30000 }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'mdz-readonly-'));
    try {
        const archive = join(dir, 'input.mdz');
        const bytes = readFileSync(fixture);
        writeFileSync(archive, bytes);
        for (const args of [['edit', archive], ['snapshot', 'create', archive, '1.0']]) {
            const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', cwd: dir });
            assert.equal(result.status, 1);
            assert.match(result.stdout + result.stderr, /MathTS workbook distributions are read-only/);
            assert.deepEqual(readFileSync(archive), bytes);
        }
        for (const command of ['export-epub', 'export-jats']) {
            const args = [cli, command, archive, '-o', archive];
            const result = spawnSync(process.execPath, args, { encoding: 'utf8', cwd: dir });
            assert.equal(result.status, 1);
            assert.match(result.stdout + result.stderr, /EEXIST/);
            assert.deepEqual(readFileSync(archive), bytes);
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
