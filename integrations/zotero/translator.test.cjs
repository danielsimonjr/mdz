const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, 'MDZ References.js'), 'utf8');
const split = source.indexOf('\n}') + 2;
const header = JSON.parse(source.slice(0, split));
const script = new vm.Script(source.slice(split));
const sample = fs.readFileSync(path.join(__dirname,
    '../../examples/scientific-paper/source/references.json'), 'utf8');

function runtime(input = '', items = []) {
    const saved = [];
    const written = [];
    const context = vm.createContext({
        Zotero: {
            read() {
                const chunk = input.slice(0, 19);
                input = input.slice(19);
                return chunk || false;
            },
            nextItem: () => items.shift() || false,
            write: text => written.push(text),
            Item: class {
                async complete() {
                    await Promise.resolve();
                    saved.push(this);
                }
            }
        },
        ZU: {
            itemFromCSLJSON(item, row) {
                item.csl = { ...row };
                delete item.csl.id;
                item.extra = 'Original metadata';
            },
            itemToCSLJSON(item) {
                return { ...item.csl, note: item.extra || undefined };
            }
        }
    });
    script.runInContext(context);
    return { context, saved, written };
}

test('translator recognizes the repository bibliography, including a UTF-8 BOM', () => {
    assert.equal(header.translatorType, 3);
    assert.equal(header.target, 'json');
    assert.equal(runtime('\uFEFF' + sample).context.detectImport(), true);
    for (const invalid of ['[]', '{}', 'broken', '[{"id":"abc"}]']) {
        assert.equal(runtime(invalid).context.detectImport(), false);
    }
});

test('import and export preserve citation IDs, authors and dates through Extra', async () => {
    const { context, saved } = runtime(sample);
    await context.doImport();
    assert.equal(saved.length, 2);
    assert.equal(saved[0].extra, 'Original metadata\nCitation Key: anthropic2026');
    const output = runtime('', saved);
    output.context.doExport();
    assert.deepEqual(JSON.parse(output.written[0]),
        JSON.parse(sample).map(row => ({ ...row, note: 'Original metadata' })));
});

test('explicit keys and stable library keys take precedence over numeric IDs', () => {
    const csl = { type: 'book', id: 123 };
    const output = runtime('', [
        { itemType: 'note' }, { itemType: 'attachment' },
        { csl, citationKey: 'A_1', extra: 'Citation Key: old' },
        { csl, key: '1ABC' }, { csl, uri: 'https://www.zotero.org/users/1/items/2DEF' }
    ]);
    output.context.doExport();
    assert.deepEqual(JSON.parse(output.written[0]).map(row => row.id),
        ['A_1', 'zotero-1ABC', 'zotero-2DEF']);
});

test('invalid or duplicate keys fail before any writes or completed items', async () => {
    for (const bad of ['duplicate', 'a,b', '12numeric', 'with spaces']) {
        const rows = ['duplicate', bad].map(id => ({ type: 'book', id }));
        const input = runtime(JSON.stringify(rows));
        await assert.rejects(input.context.doImport(), /citation key/);
        assert.equal(input.saved.length, 0);
        const output = runtime('', rows.map(csl => ({ csl, citationKey: csl.id })));
        assert.throws(() => output.context.doExport(), /citation key/);
        assert.equal(output.written.length, 0);
    }
});
