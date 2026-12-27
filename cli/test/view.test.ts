import { test } from 'node:test';
import assert from 'node:assert/strict';
import AdmZip from 'adm-zip';
import { renderViewer } from '../src/commands/view.js';

function archive(allowLinks = false) {
    const zip = new AdmZip({ noSort: true });
    const manifest = {
        mdz_version: '2.0.0',
        document: { title: '<strong>Archive</strong>', authors: [{ name: '<b>Author</b>' }] },
        content: {
            entry_point: 'document.md',
            locales: { default: 'de', available: [{ tag: 'de', entry_point: 'de/text.md' }] },
        },
        assets: { images: [{ path: 'assets/images/chart.png' }] },
        security: { permissions: { allow_external_links: allowLinks } },
    };
    zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest)));
    zip.addFile('document.md', Buffer.from('English'));
    zip.addFile('de/text.md', Buffer.from([
        '# Titel {:.center}', '**Text**', '<aside>Literal HTML</aside>',
        '![Chart](assets/images/chart.png)', '![Remote](https://example.invalid/remote.png)',
        '[Reference](https://example.invalid/)', '[Unknown](file:///local/path)',
    ].join('\n\n')));
    zip.addFile('assets/images/chart.png', Buffer.from('chart'));
    return zip;
}

test('local viewer uses the declared default, escapes HTML, and loads only embedded images', () => {
    const html = renderViewer(archive());
    assert.match(html, /<html lang="de">/);
    assert.match(html, /<h1 class="align-center">Titel<\/h1>/);
    assert.match(html, /<strong>Text<\/strong>/);
    assert.match(html, /&lt;aside&gt;Literal HTML&lt;\/aside&gt;/);
    assert.match(html, /&lt;strong&gt;Archive&lt;\/strong&gt;/);
    assert.match(html, /&lt;b&gt;Author&lt;\/b&gt;/);
    assert.match(html, /<img alt="Chart" src="data:image\/png;base64,Y2hhcnQ=">/);
    assert.match(html, /download="chart.png"/);
    assert.doesNotMatch(html, /<script|<aside>Literal|<b>Author|example\.invalid|file:\/\/|English/);
});

test('permitting HTTP links never enables remote image loads or local-file links', () => {
    const html = renderViewer(archive(true));
    assert.match(html, /href="https:\/\/example\.invalid\/" rel="noopener noreferrer"/);
    assert.doesNotMatch(html, /src="https:|file:\/\/|<script/);
});
