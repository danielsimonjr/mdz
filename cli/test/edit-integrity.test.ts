import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { digestHex } from '@mdz-format/validation/archive';
import AdmZip from 'adm-zip';
import { MDZEditor } from '../src/commands/edit.js';

const entry = 'paper/main.md';
const original = Buffer.from('\uFEFF# Test\r\n');
const digest = (algorithm: string, data: Buffer) => algorithm + ':' + digestHex(algorithm, data);

function sample(algorithm: string) {
    const zip = new AdmZip({ noSort: true });
    const stamp = '2026-01-01T00:00:00Z';
    const manifest = {
        mdz_version: '2.0.0',
        document: {
            id: '12345678-1234-4000-8000-000000000000', title: 'Test',
            created: stamp, modified: stamp, content_id: digest(algorithm, original),
        },
        content: { entry_point: entry },
    };
    zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest)));
    zip.addFile(entry, original);
    return zip;
}

test('edit preserves raw UTF-8 bytes and refreshes the declared digest across saves', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mdz-edit-'));
    try {
        for (const algorithm of ['sha256', 'sha512', 'blake3']) {
            const file = join(dir, algorithm + '.mdz');
            sample(algorithm).writeZip(file);
            const editor = new MDZEditor(file);
            assert.equal(await editor.load(), true);
            for (const suffix of ['', 'Résumé\r\n', 'More']) {
                editor.content += suffix;
                await editor.save();
                const saved = new AdmZip(file);
                const expected = Buffer.from(editor.content);
                if (!suffix) assert.deepEqual(expected, original);
                assert.deepEqual(saved.readFile(entry), expected);
                const manifest = JSON.parse(saved.readAsText('manifest.json'));
                assert.equal(manifest.document.content_id, digest(algorithm, expected));
            }
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('edit refuses stale digests and detached signatures without rewriting the original', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mdz-protected-'));
    try {
        for (const kind of ['stale', 'signed']) {
            const file = join(dir, kind + '.mdz');
            const zip = sample('sha256');
            if (kind === 'stale') zip.updateFile(entry, Buffer.from('changed'));
            else zip.addFile('security/signatures.json', Buffer.from('{"signatures":[]}'));
            zip.writeZip(file);
            const original = readFileSync(file);
            assert.equal(await new MDZEditor(file).load(), false);
            assert.deepEqual(readFileSync(file), original);
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
