import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import AdmZip from 'adm-zip';
import { renderChapters } from '../src/commands/export-epub.js';

const marker = '<!-- mdz:chapter-break -->';

test('chapter comments inside examples, prose and quotes do not split the spine', () => {
    const markdown = [
        '~~~html', marker, '~~~', '', '    ' + marker, '',
        'Inline ' + marker, '', '> ' + marker, '', '---', '', 'After',
    ].join('\n');
    const chapters = renderChapters(markdown, 'Single');
    assert.equal(chapters.length, 1);
    assert.equal(chapters[0].file, 'content.xhtml');
    assert.equal(chapters[0].title, 'Single');
    assert.match(chapters[0].bodyHtml, /<hr\/>/);
    assert.match(chapters[0].bodyHtml, /After/);
});

test('a misplaced boundary cannot split a figure across two XHTML documents', () => {
    const chapters = renderChapters(['::fig{id=plot}', 'A', marker, 'B', ':::', marker, 'C'].join('\n\n'), 'Book');
    assert.equal(chapters.length, 2);
    assert.match(chapters[0].bodyHtml, /<figure [^>]*>[\s\S]*A[\s\S]*B[\s\S]*<\/figure>/);
    assert.match(chapters[1].bodyHtml, /<p>C<\/p>/);
});

test('empty sections are skipped and only exact standalone markers create boundaries', () => {
    const markdown = [
        marker, '# A *heading*', marker, marker, 'Body', '<!-- mdz:chapter-break extra -->', marker,
    ].join('\r\n\r\n');
    const chapters = renderChapters(markdown, 'Book');
    assert.deepEqual(chapters.map(c => c.title), ['A heading', 'Chapter 2']);
    assert.deepEqual(renderChapters(marker, 'Empty').map(c => c.file), ['content.xhtml']);
});

test('EPUB spine, navigation and image references survive export, import and re-export', { timeout: 60000 }, () => {
    const cli = path.resolve(import.meta.dir, '../src/index.ts');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdz-spine-'));
    try {
        const source = new AdmZip();
        const image = 'assets/images/chart.png';
        source.addFile('manifest.json', Buffer.from(JSON.stringify({
            mdz_version: '2.0.0',
            document: { title: 'Reading order', language: 'en' },
            content: { entry_point: 'document.md' },
            assets: { images: [{ path: image, mime_type: 'image/png' }] },
        })));
        source.addFile(image, Buffer.from('image bytes'));
        source.addFile('document.md', Buffer.from([
            '# First & Last', 'First body.', marker,
            '# ../../outside', 'Second body.', `![Chart](${image})`, marker,
            '# First & Last', 'Third body.',
        ].join('\n\n')));
        source.writeZip(path.join(dir, 'source.mdz'));
        const run = (...args: string[]) => execFileSync(process.execPath, [cli, ...args], { cwd: dir });
        run('export-epub', 'source.mdz', '-o', 'first.epub');
        run('import-epub', 'first.epub', '-o', 'restored.mdz');
        const restored = new AdmZip(path.join(dir, 'restored.mdz')).readAsText('document.md');
        assert.equal(restored.split(marker).length, 3);
        run('export-epub', 'restored.mdz', '-o', 'second.epub');

        for (const file of ['first.epub', 'second.epub']) {
            const zip = new AdmZip(path.join(dir, file));
            const opf = zip.readAsText('OPS/content.opf');
            const nav = zip.readAsText('OPS/Text/nav.xhtml');
            const ids = ['chapter-1', 'chapter-2', 'chapter-3'];
            assert.deepEqual(Array.from(opf.matchAll(/<itemref idref="([^"]+)"/g), m => m[1]), ids);
            assert.deepEqual(Array.from(nav.matchAll(/<a href="([^"]+)"/g), m => m[1]), ids.map(id => id + '.xhtml'));
            assert.match(nav, />First &amp; Last<\/a>/);
            assert.equal(zip.getEntry('OPS/Text/content.xhtml'), null);
            ids.forEach((id, i) => {
                const href = `Text/${id}.xhtml`;
                assert.ok(opf.includes(`id="${id}" href="${href}"`));
                const chapter = zip.readAsText('OPS/' + href);
                assert.ok(chapter.includes(['First', 'Second', 'Third'][i] + ' body.'));
                assert.equal(chapter.split(' body.').length, 2);
                assert.ok(!chapter.includes(marker));
                if (i === 1) assert.match(chapter, /<img src="\.\.\/Images\/chart.png"[^>]*\/>/);
            });
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
