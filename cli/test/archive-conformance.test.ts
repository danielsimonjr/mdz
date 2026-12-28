import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import AdmZip from 'adm-zip';
import { archiveErrors, digestHex, orderedMembers, parseManifest, validArchivePath } from '@mdz-format/validation/archive';
import { archiveBytes, localMembers } from '../src/lib/archive-output.js';
import { MDZValidator, collectA11yScans } from '../src/commands/validate.js';
import { convertNotebook } from '../src/commands/import-ipynb.js';

const digest = (text: string) => 'sha256:' + createHash('sha256').update(text).digest('hex');
const manifest = {
    mdz_version: '2.0.0',
    document: {
        id: '12345678-1234-4000-8000-000000000000', title: 'Book',
        created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z',
    },
    content: {
        entry_point: 'book/main.md',
        locales: {
            default: 'en',
            available: [{ tag: 'en', entry_point: 'book/main.md' }, { tag: 'fr', entry_point: 'fr/livre.md' }],
        },
        variants: [{ id: 'short', entry_point: 'short.md' }],
    },
    assets: {
        fonts: [{ path: 'assets/fonts/f.woff', content_hash: digest('font') }],
        data: [{ path: 'assets/data/a.csv', content_hash: digest('table') }],
        images: [{
            path: 'assets/images/a.png', content_hash: digest('large'),
            variants: [{ path: 'assets/images/b.png', content_hash: digest('sm') }],
            locales: [{ tag: 'fr', path: 'assets/images/c.png' }],
        }],
    },
};

function archive() {
    const zip = new AdmZip({ noSort: true });
    const files = {
        'assets/images/a.png': 'large', 'assets/images/c.png': 'fr.', 'assets/images/b.png': 'sm',
        'assets/fonts/f.woff': 'font', 'assets/data/a.csv': 'table',
        'annotations/annotations.json': '{}', 'styles/z.css': '', 'styles/a.css': '',
        'fr/livre.md': 'French', 'short.md': 'Short', 'book/main.md': 'English',
        'manifest.json': JSON.stringify(manifest),
    };
    for (const [name, data] of Object.entries(files)) zip.addFile(name, Buffer.from(data));
    return zip;
}

async function validate(bytes: Buffer) {
    const dir = mkdtempSync(join(tmpdir(), 'mdz-v2-'));
    try {
        const path = join(dir, 'book.mdz');
        writeFileSync(path, bytes);
        const validator = new MDZValidator(path);
        await validator.validate();
        return validator;
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

test('§10.2 writers and validation use local header offsets and actual uncompressed sizes', async () => {
    const zip = archive();
    const unsorted = await validate(zip.toBuffer());
    assert.ok(unsorted.errors.some(issue => issue.message.includes('must be first')));
    const bytes = archiveBytes(zip);
    assert.deepEqual(localMembers(new AdmZip(bytes).getEntries().reverse()).map(m => m.name), [
        'manifest.json', 'book/main.md', 'fr/livre.md', 'short.md', 'styles/a.css', 'styles/z.css',
        'annotations/annotations.json', 'assets/data/a.csv', 'assets/fonts/f.woff',
        'assets/images/b.png', 'assets/images/c.png', 'assets/images/a.png',
    ]);
    const validator = await validate(bytes);
    assert.deepEqual(validator.errors, []);
    assert.ok(!validator.warnings.some(w => w.message.includes('Orphaned')));
    assert.deepEqual(collectA11yScans(validator).map(s => [s.path, s.locale]), [
        ['book/main.md', null], ['fr/livre.md', 'fr'], ['short.md', null],
    ]);
});

test('rejects incomplete manifest, missing alternatives, invalid UTF-8 and stale variant digests', async () => {
    const zip = archive();
    zip.updateFile('manifest.json', Buffer.from(JSON.stringify({ ...manifest, document: { title: 'Missing ID' } })));
    assert.throws(() => archiveBytes(zip), /Invalid MDZ manifest/);
    for (const path of ['book/main.md', 'fr/livre.md', 'short.md', 'assets/images/c.png']) {
        const incomplete = archive();
        incomplete.deleteFile(path);
        assert.throws(() => archiveBytes(incomplete), /Missing/);
    }
    const invalid = archive();
    invalid.updateFile('fr/livre.md', Buffer.from([0xff]));
    assert.throws(() => archiveBytes(invalid));
    const changed = archive();
    changed.updateFile('assets/images/b.png', Buffer.from('xx'));
    const result = await validate(archiveBytes(changed));
    assert.ok(result.errors.some(e => e.message.includes('b.png mismatch')));
});

test('archive checks detect file/directory collisions and missing declared files', () => {
    const members = ['manifest.json', 'document.md', 'dir', 'dir/file'].map(name => ({ name, size: 0 }));
    const errors = archiveErrors({
        content: { additional_files: [{ path: 'missing.md' }] },
        history: { graph_file: 'history/graph.json' },
    }, members);
    for (const expected of ['collide', 'additional_files', 'graph_file']) {
        assert.ok(errors.some(message => message.includes(expected)));
    }
    for (const path of ['/root', 'dir/../x', 'dir./x', 'dir//x', 'a\\b', 'x:', 'a\u009f', 'x'.repeat(256)]) {
        assert.equal(validArchivePath(path), false, path);
    }
    assert.equal(validArchivePath('📖'.repeat(255)), true);
    const styles = ['styles/📖', 'styles/דּ'].map(name => ({ name, size: 1 }));
    assert.equal(orderedMembers({}, styles)[0].name, 'styles/דּ');
});

test('duplicate manifest keys including escaped spellings fail before verification', () => {
    const valid = Buffer.from('{"a":{"k":"{ \\" }"},"b":{"k":2}}');
    assert.deepEqual(parseManifest(valid), { a: { k: '{ " }' }, b: { k: 2 } });
    assert.throws(() => parseManifest(Buffer.from('{"o":[{"key":1,"\\u006bey":2}]}')), /Duplicate manifest key/);
});

test('notebook images are inventoried with size and content_hash', () => {
    const image = Buffer.from('image');
    const conversion = convertNotebook({ cells: [{
        cell_type: 'code', source: 'show()', outputs: [
            { output_type: 'display_data', data: { 'image/png': image.toString('base64') } },
        ],
    }] }, 'paper.ipynb');
    assert.deepEqual(conversion.manifest.assets.images, [{
        path: 'assets/images/cell-1.png', mime_type: 'image/png', size_bytes: image.length, content_hash: digest('image'),
    }]);
});

test('content-addressed copies must match their filename, with or without an extension', async () => {
    const path = 'assets/by-hash/' + digest('large').replace(':', '/') + '.png';
    const zip = archive();
    zip.addFile(path, Buffer.from('large'));
    const bytes = archiveBytes(zip);
    const ok = await validate(bytes);
    assert.deepEqual(ok.errors, []);
    assert.ok(!ok.warnings.some(w => w.message.includes('Orphaned')));
    const tampered = new AdmZip(bytes, { noSort: true });
    tampered.updateFile(path, Buffer.from('wrong'));
    assert.throws(() => archiveBytes(tampered), /Content-addressed file mismatch/);
    const mismatch = await validate(tampered.toBuffer());
    assert.ok(mismatch.errors.some(e => e.message.includes('content-addressed file') && e.message.includes('mismatch')));
});

test('verifies BLAKE3 and SHA-512 over raw entry-point bytes', async () => {
    const blank = new Uint8Array();
    assert.equal(digestHex('blake3', blank), 'af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262');
    assert.equal(digestHex('sha512', blank), createHash('sha512').digest('hex'));
    for (const algorithm of ['blake3', 'sha512']) {
        const zip = archive();
        zip.updateFile('book/main.md', Buffer.alloc(0));
        const content_id = algorithm + ':' + digestHex(algorithm, blank);
        zip.updateFile('manifest.json', Buffer.from(JSON.stringify({
            ...manifest, document: { ...manifest.document, content_id },
        })));
        const valid = await validate(archiveBytes(zip));
        assert.deepEqual(valid.errors, []);
        zip.updateFile('book/main.md', Buffer.from('modified'));
        const invalid = await validate(archiveBytes(zip));
        assert.ok(invalid.errors.some(e => e.message.includes('content_id mismatch')));
    }
});

test('§14 checks accessibility file references without treating inline descriptions as paths', () => {
    const names = ['long_description_path', 'audio_description_track', 'sign_language_track',
        'extended_descriptions', 'transcript', 'sonification', 'tactile_alternative'];
    const accessibility = {
        long_description: 'A detailed description', mathml: '<math></math>',
        ...Object.fromEntries(names.map(name => [name, 'assets/' + name])),
    };
    const files = ['manifest.json', 'document.md', 'assets/video.mp4'].map(name => ({ name, size: 0 }));
    const source = { assets: { video: [{ path: 'assets/video.mp4', accessibility }] } };
    const errors = archiveErrors(source, files);
    assert.equal(errors.length, names.length);
    for (const name of names) assert.ok(errors.some(issue => issue.includes('accessibility.' + name)));
    const present = [...files, ...names.map(name => ({ name: 'assets/' + name, size: 0 }))];
    assert.deepEqual(archiveErrors(source, present), []);
});

test('snapshots follow a custom primary path and export valid version metadata', async () => {
    const { createSubcommand, exportSubcommand } = await import('../src/commands/snapshot.js');
    const { manifestErrors } = await import('@mdz-format/validation');
    const dir = mkdtempSync(join(tmpdir(), 'mdz-snapshot-'));
    try {
        const path = join(dir, 'book.mdz');
        const output = join(dir, 'first.md');
        const zip = archive();
        const source = { ...manifest, document: { ...manifest.document, content_id: digest('English') } };
        zip.updateFile('manifest.json', Buffer.from(JSON.stringify(source)));
        writeFileSync(path, archiveBytes(zip));
        createSubcommand(path, { version: '1.0' });
        const current = new AdmZip(path, { noSort: true });
        current.updateFile('book/main.md', Buffer.from('New'));
        current.updateFile('manifest.json', Buffer.from(JSON.stringify({
            ...source, document: { ...source.document, content_id: digest('New') },
        })));
        writeFileSync(path, archiveBytes(current));
        exportSubcommand(path, '1.0', { output, withManifest: true });
        const sidecar = JSON.parse(readFileSync(output + '.manifest.json', 'utf8'));
        assert.deepEqual(manifestErrors(sidecar), []);
        assert.equal(sidecar.document.content_id, digest('English'));
        assert.equal(sidecar.document.version, '1.0');
        assert.equal(readFileSync(output, 'utf8'), 'English');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('snapshot export rolls back new content when the manifest destination is occupied', async () => {
    const { createSubcommand, exportSubcommand } = await import('../src/commands/snapshot.js');
    const dir = mkdtempSync(join(tmpdir(), 'mdz-snapshot-conflict-'));
    try {
        const file = join(dir, 'book.mdz');
        writeFileSync(file, archiveBytes(archive()));
        createSubcommand(file, { version: '1.0' });
        const source = readFileSync(file);
        const output = join(dir, 'chapter.md');
        const sidecar = output + '.manifest.json';
        const attempt = () => exportSubcommand(file, '1.0', { output, withManifest: true });
        writeFileSync(sidecar, 'existing manifest');
        assert.throws(attempt, /EEXIST/);
        assert.equal(existsSync(output), false);
        assert.equal(readFileSync(sidecar, 'utf8'), 'existing manifest');
        rmSync(sidecar);
        symlinkSync(file, sidecar);
        assert.throws(attempt, /EEXIST/);
        assert.equal(existsSync(output), false);
        assert.deepEqual(readFileSync(sidecar), source);
        writeFileSync(output, 'existing chapter');
        assert.throws(attempt, /EEXIST/);
        assert.equal(readFileSync(output, 'utf8'), 'existing chapter');
        assert.deepEqual(readFileSync(file), source);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('§12.4 local include pins cover the whole file, including bytes outside the fragment', async () => {
    const zip = archive();
    const body = '# Title\n\n# Details\n';
    const includes = [
        { id: 'local', target: 'extra.md#title', content_hash: digest(body) },
        { id: 'external', target: 'https://example.invalid/external', content_hash: digest(body) },
    ];
    zip.updateFile('manifest.json', Buffer.from(JSON.stringify({
        ...manifest, content: { ...manifest.content, includes },
    })));
    zip.addFile('extra.md', Buffer.from(body));
    const valid = await validate(archiveBytes(zip));
    assert.deepEqual(valid.errors, []);
    assert.ok(valid.warnings.some(issue => issue.message.includes('External include digest not verified')));
    zip.updateFile('extra.md', Buffer.from(body + 'changed'));
    const invalid = await validate(archiveBytes(zip));
    assert.ok(invalid.errors.some(issue => issue.message.includes('include extra.md mismatch')));
});

test('§4 and §11 validate Markdown assets without interpreting code or cached output', async () => {
    const zip = archive();
    zip.updateFile('book/main.md', Buffer.from([
        '![Photo](assets/images/a.png "Caption")',
        '', '`![inline example](not-a-file)`',
        '', '::cell{language="python"}', '```python', 'print("![demo](absent)")', '```',
        '::output{type="text"}', '```', '::video[example]{src="absent.mp4"}', '```',
    ].join('\n')));
    assert.deepEqual((await validate(archiveBytes(zip))).errors, []);
    zip.updateFile('book/main.md', Buffer.from('::video[clip]{src="missing.mp4"}'));
    const bad = await validate(archiveBytes(zip));
    assert.ok(bad.errors.some(issue => issue.message.includes('missing.mp4')));
});
