import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import AdmZip from 'adm-zip';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalManifest } from '../src/lib/manifest.js';

test('legacy version is read without mutating the original manifest', () => {
    const input = Object.freeze({ mdx_version: '1.1.0', document: { title: 'Title' } });
    assert.deepEqual(canonicalManifest(input), {
        mdz_version: '1.1.0', document: input.document
    });
});

test('both version keys are rejected even when their values agree', () => {
    for (const legacy of ['1.1.0', '2.0.0']) {
        assert.throws(() => canonicalManifest({ mdz_version: '2.0.0', mdx_version: legacy }),
            /Duplicate version fields/);
    }
});

test('validate --profile mdz-core accepts a legacy archive', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'mdz-profile-'));
    try {
        const zip = new AdmZip();
        const file = join(tmp, 'legacy.mdx');
        const timestamp = '2026-01-01T00:00:00Z';
        zip.addFile('manifest.json', Buffer.from(JSON.stringify({
            mdx_version: '1.1.0',
            document: {
                id: '00000000-0000-4000-8000-000000000001', title: 'Test',
                created: timestamp, modified: timestamp
            },
            content: { entry_point: 'document.md' }
        })));
        zip.addFile('document.md', Buffer.from('# Test'));
        zip.writeZip(file);
        const proc = spawnSync(process.execPath, [
            join(import.meta.dir, '../src/index.ts'), 'validate', file, '--profile', 'mdz-core', '--verbose'
        ], { encoding: 'utf8' });
        assert.equal(proc.status, 0, proc.stdout + proc.stderr);
        assert.match(proc.stdout, /Validated against profile: MDZ Core/);
    } finally {
        rmSync(tmp, { recursive: true, force: true });
    }
});
