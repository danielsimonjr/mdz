import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import AdmZip from 'adm-zip';
import { historyGraphErrors } from '@mdz-format/validation/history';
import { MDZValidator } from '../src/commands/validate.js';

const nodes = ['root', 'a', 'b', 'merged'].map(id => ({ id }));
const edges = [
    { from: 'root', to: 'a' }, { from: 'root', to: 'b' },
    { from: 'a', to: 'merged' }, { from: 'b', to: 'merged' },
];
const graph = { nodes, edges };

test('§15.4 accepts forks and merges in any node order and rejects invalid graph data', () => {
    assert.deepEqual(historyGraphErrors({ nodes: [...nodes].reverse(), edges }), []);
    for (const bad of [null, [], {}, { nodes, edges: {} }, { nodes: [null], edges: [] }]) {
        assert.ok(historyGraphErrors(bad).length);
    }
    assert.match(historyGraphErrors({ nodes: [...nodes, nodes[0]], edges }).join(), /Duplicate node/);
    const dangling = historyGraphErrors({ nodes, edges: [{ from: 'missing', to: 'unknown' }] });
    assert.match(dangling.join(), /from/);
    assert.match(dangling.join(), /to/);
    for (const edge of [{ from: 'a', to: 'a' }, { from: 'merged', to: 'root' }]) {
        assert.match(historyGraphErrors({ nodes, edges: [...edges, edge] }).join(), /cycle/);
    }
});

test('§15.4 checks deeply nested and disconnected components without recursion', () => {
    const chain = Array.from({ length: 15000 }, (_, i) => ({ id: String(i) }));
    const links = chain.slice(1).map(({ id }, i) => ({ from: String(i), to: id }));
    assert.deepEqual(historyGraphErrors({ nodes: chain, edges: links }), []);
    const disconnected = { nodes: [...chain, ...nodes], edges: [...links, ...edges, { from: 'a', to: 'root' }] };
    assert.match(historyGraphErrors(disconnected).join(), /cycle/);
});

async function validate(path: string) {
    const validator = new MDZValidator(path);
    await validator.validate();
    return validator.errors.map(issue => issue.message).join('\n');
}

test('§15.5 validates the graph declared by an archive and the comprehensive example', async () => {
    assert.equal(await validate(resolve(import.meta.dir, '../../examples/v2/comprehensive.mdz')), '');
    const dir = mkdtempSync(join(tmpdir(), 'mdz-graph-'));
    try {
        const archive = join(dir, 'history.mdz');
        async function check(graphPath: string, data: string, declared = true) {
            const manifest = {
                mdz_version: '2.0.0',
                document: {
                    id: '12345678-1234-4000-8000-000000000000', title: 'Book',
                    created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z',
                },
                content: { entry_point: 'document.md' },
                history: declared ? { graph_file: graphPath } : undefined,
            };
            const zip = new AdmZip({ noSort: true });
            zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest)));
            zip.addFile('document.md', Buffer.from('# History'));
            zip.addFile(graphPath, Buffer.from(data));
            zip.writeZip(archive);
            return validate(archive);
        }
        assert.equal(await check('history/custom.json', JSON.stringify(graph)), '');
        assert.match(await check('history/graph.json', JSON.stringify(graph), false), /history.graph_file/);
        assert.match(await check('history/custom.json', '{'), /Invalid history graph/);
        assert.match(await check('history/custom.json', JSON.stringify({ nodes, edges: [...edges, { from: 'merged', to: 'a' }] })), /cycle/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
