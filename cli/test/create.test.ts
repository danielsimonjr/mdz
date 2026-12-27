import { test } from 'node:test';
import assert from 'node:assert/strict';

import { renderTemplate } from '../src/commands/create.js';

test('create preserves dollar sequences and placeholder text in prompt answers', () => {
    const answers = {
        title: 'Price $$ and $& by {{author}}',
        description: "Examples $' and $` on {{date}}",
        author: 'Editor {{version}}',
        date: '2026-01-01',
        version: '1.0.0'
    };
    assert.equal(
        renderTemplate('# {{title}}\n{{description}}\nBy {{author}}', answers),
        `# ${answers.title}\n${answers.description}\nBy ${answers.author}`
    );
});

test('create replaces repeated fields and leaves unknown tokens intact', () => {
    assert.equal(
        renderTemplate('{{title}} {{version}} ({{date}})\n{{title}} {{unknown}}', {
            title: 'Report',
            version: '1.0.0',
            date: '2026-01-01'
        }),
        'Report 1.0.0 (2026-01-01)\nReport {{unknown}}'
    );
});
