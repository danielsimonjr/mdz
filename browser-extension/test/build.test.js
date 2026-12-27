/** Exercise the same packaging path used for release artifacts. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const AdmZip = require('adm-zip');
const { buildExtensionZip, sha256 } = require('../build.js');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdz-extension-'));
const first = path.join(temp, 'first.zip');
let zip;
before(() => {
    buildExtensionZip(first);
    zip = new AdmZip(first);
});
after(() => fs.rmSync(temp, { recursive: true, force: true }));

test('two independent builds agree across working directories and timezones', () => {
    const second = path.join(temp, 'second.zip');
    execFileSync(process.execPath, [require.resolve('../build.js'), '--output', second], {
        cwd: temp,
        env: { ...process.env, TZ: 'Pacific/Honolulu' },
    });
    assert.equal(sha256(first), sha256(second));
});

test('build excludes test/ and host metadata', () => {
    for (const entry of zip.getEntries()) {
        assert.doesNotMatch(entry.entryName, /(^|\/)(test\/|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/);
    }
});

test('build includes the manifest, extension files and standalone viewer', () => {
    const names = zip.getEntries().map(e => e.entryName);
    assert.ok(names.includes('manifest.json'));
    for (const dir of ['background', 'content', 'popup', 'viewer', 'icons']) {
        assert.ok(names.some(n => n.startsWith(dir + '/')), dir + ' entries missing');
    }
    const vendor = 'vendor/mdz-viewer.js';
    const bytes = zip.readFile(vendor);
    assert.ok(bytes?.length, 'viewer module missing or empty');
    assert.deepEqual(bytes, fs.readFileSync(path.join(__dirname, '../../packages/mdz-viewer/dist/viewer.js')));
    assert.ok(zip.readAsText('viewer/viewer.js').includes('../' + vendor));

    // Import from an isolated directory without access to workspace dependencies.
    fs.writeFileSync(path.join(temp, 'viewer.mjs'), bytes);
    execFileSync(process.execPath, ['--input-type=module', '-e', `
        import assert from 'node:assert/strict';
        globalThis.HTMLElement = class {};
        const components = new Map();
        globalThis.customElements = {
            get: name => components.get(name),
            define: (name, component) => components.set(name, component),
        };
        const viewer = await import('./viewer.mjs');
        assert.equal(typeof viewer.MDZViewerElement, 'function');
        assert.equal(components.get('mdz-viewer'), viewer.MDZViewerElement);
    `], { cwd: temp });
});
