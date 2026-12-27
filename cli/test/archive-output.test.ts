import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import AdmZip from 'adm-zip';
import { test } from 'node:test';
import assert from 'node:assert/strict';

function cli(...args: string[]) {
    return spawnSync(process.execPath, [join(import.meta.dir, '../src/index.ts'), ...args],
        { encoding: 'utf8', timeout: 10000 });
}

test('legacy mutation requires a fresh canonical copy', { timeout: 30000 }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'mdz-mutation-'));
    try {
        const fresh = join(dir, 'new.mdz');
        const legacy = join(dir, 'old.mdx');
        const zip = new AdmZip();
        zip.addFile('document.md', Buffer.from('Original'));
        zip.addFile('assets/chart.png', Buffer.from('Chart'));
        for (const [name, key] of [['old.mdx', 'mdx_version'], ['old.mdz', 'mdx_version'],
                                   ['canonical.MDX', 'mdz_version']]) {
            const input = join(dir, name);
            zip.addFile('manifest.json', Buffer.from(JSON.stringify({ [key]: '1.1.0' })));
            zip.writeZip(input);
            const before = readFileSync(input);
            for (const args of [['edit', input], ['snapshot', 'create', input, '1']]) {
                const result = cli(...args);
                assert.equal(result.status, 1, result.stderr);
                assert.match(result.stderr, /read-only.*mdz convert/);
            }
            assert.deepEqual(readFileSync(input), before);
        }
        const converted = cli('convert', legacy, '-o', fresh);
        assert.equal(converted.status, 0, converted.stderr);
        const output = new AdmZip(fresh);
        assert.deepEqual(JSON.parse(output.readAsText('manifest.json')), { mdz_version: '1.1.0' });
        assert.equal(output.readAsText('document.md'), 'Original');
        assert.equal(output.readAsText('assets/chart.png'), 'Chart');
        assert.equal(output.getEntries()[0].entryName, 'manifest.json');
        assert.equal(cli('snapshot', 'create', fresh, '1').status, 0);
        assert.equal(new AdmZip(fresh).getEntries()[0].entryName, 'manifest.json');
        const snapshot = readFileSync(fresh);
        assert.equal(cli('convert', legacy, '-o', fresh).status, 1);
        assert.deepEqual(readFileSync(fresh), snapshot);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('create and import refuse legacy output names and protect existing archives', { timeout: 20000 }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'mdz-output-'));
    try {
        const invalid = join(dir, 'output.MDX');
        for (const args of [['create'], ['import-ipynb', 'input.ipynb'], ['import-epub', 'input.epub']]) {
            const result = cli(...args, '-o', invalid);
            assert.equal(result.status, 1);
            assert.match(result.stderr, /ending in .mdz/);
            assert.equal(existsSync(invalid), false);
        }
        const input = join(dir, 'input.ipynb');
        const existing = join(dir, 'input.mdz');
        writeFileSync(input, '{"cells":[]}');
        writeFileSync(existing, 'Original');
        const result = cli('import-ipynb', input);
        assert.equal(result.status, 1);
        assert.match(result.stderr, /already exists/);
        assert.equal(readFileSync(existing, 'utf8'), 'Original');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('conversion refuses detached signatures without producing a new archive', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mdz-signed-'));
    try {
        const input = join(dir, 'signed.mdx');
        const output = join(dir, 'copy.mdz');
        const zip = new AdmZip();
        zip.addFile('manifest.json', Buffer.from('{"mdx_version":"2.0.0"}'));
        zip.addFile('security/signatures.json', Buffer.from('[]'));
        zip.writeZip(input);
        const result = cli('convert', input, '-o', output);
        assert.equal(result.status, 1);
        assert.match(result.stderr, /signature/);
        assert.equal(existsSync(output), false);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('conversion renames only annotation fields and preserves canonical bytes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mdz-annotations-'));
    try {
        const input = join(dir, 'old.mdx');
        const output = join(dir, 'copy.mdz');
        const again = join(dir, 'again.mdz');
        const path = 'annotations/annotations.json';
        const zip = new AdmZip();
        const opaque = {
            id: 'urn:mdx:annotation:original',
            body: { value: 'mdx:status and mdx:replies', 'mdx:status': 'literal' },
            'mdx:custom': true
        };
        const replies = [{ id: 'urn:mdx:reply:1', body: { value: 'mdx:replies' } }];
        zip.addFile('manifest.json', Buffer.from('{"mdx_version":"1.1.0"}'));
        zip.addFile(path, Buffer.from(JSON.stringify({
            schema_version: '1.0.0',
            annotations: [
                { ...opaque, 'mdx:status': 'open', 'mdx:replies': replies },
                { 'mdz:status': 'closed', 'mdx:replies': [] }
            ]
        })));
        zip.writeZip(input);
        const before = readFileSync(input);
        const converted = cli('convert', input, '-o', output);
        assert.equal(converted.status, 0, converted.stderr);
        assert.deepEqual(readFileSync(input), before);
        const bytes = new AdmZip(output).readAsText(path);
        assert.deepEqual(JSON.parse(bytes), {
            schema_version: '1.0.0',
            annotations: [
                { ...opaque, 'mdz:status': 'open', 'mdz:replies': replies },
                { 'mdz:status': 'closed', 'mdz:replies': [] }
            ]
        });
        assert.equal(cli('convert', output, '-o', again).status, 0);
        assert.equal(new AdmZip(again).readAsText(path), bytes);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('ambiguous annotation keys abort conversion before output is written', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mdz-ambiguous-'));
    try {
        const input = join(dir, 'old.mdx');
        const output = join(dir, 'copy.mdz');
        for (const field of ['status', 'replies']) {
            const zip = new AdmZip();
            zip.addFile('manifest.json', Buffer.from('{"mdx_version":"1.1.0"}'));
            zip.addFile('annotations/annotations.json', Buffer.from(JSON.stringify({
                annotations: [{}, { [`mdx:${field}`]: null, [`mdz:${field}`]: null }]
            })));
            zip.writeZip(input);
            const result = cli('convert', input, '-o', output);
            assert.equal(result.status, 1);
            assert.match(result.stderr, /Ambiguous annotations\[1\]/);
            assert.equal(existsSync(output), false);
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
