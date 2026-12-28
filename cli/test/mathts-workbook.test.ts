import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import AdmZip from 'adm-zip';
import { digestHex } from '@mdz-format/validation/archive';
import { MATHTS_WORKBOOK } from '@mdz-format/validation/profiles';
import { MDZValidator } from '../src/commands/validate.js';

const fixture = join(import.meta.dir, '../../examples/v2/mathts-workbook.mdz');
const cli = join(import.meta.dir, '../src/index.ts');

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
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
