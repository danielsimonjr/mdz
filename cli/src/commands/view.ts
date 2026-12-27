/**
 * View command - Opens MDZ file in browser viewer
 */

import fs from 'fs';
import { parseManifest } from '@mdz-format/validation/archive';
import { canonicalManifest } from '../lib/manifest.js';
import path from 'path';
import http from 'http';
import chalk from 'chalk';
import open from 'open';
import ora from 'ora';
import AdmZip from 'adm-zip';
import { marked, Renderer } from 'marked';

const escapeText = (text: unknown) => String(text ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

/** All Markdown parsing happens locally. Only generated markup reaches the
 * browser, with no script, inline archive HTML, or remote subresources. */
function renderMarkdown(content: string, assets: Map<string, string>, externalLinks: boolean) {
    const renderer = new Renderer();
    renderer.html = escapeText;
    renderer.text = text => text.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    renderer.link = (href, _title, text) => {
        if (href.startsWith('#')) return `<a href="${escapeText(href)}">${text}</a>`;
        if (!externalLinks || !/^https?:\/\//i.test(href)) return text;
        return `<a href="${escapeText(href)}" rel="noopener noreferrer" target="_blank">${text}</a>`;
    };
    renderer.image = (href, _title, alt) => {
        const data = assets.get(href);
        if (!data?.startsWith('data:image/')) return escapeText(alt || href);
        return `<img alt="${escapeText(alt)}" src="${escapeText(data)}">`;
    };
    // Alignment classes come only from the fixed v1.1 vocabulary.
    const aligned = (tag: string, text: string) => {
        const suffix = /\s*\{:\.(left|center|right|justify)\}\s*$/.exec(text);
        const attr = suffix ? ` class="align-${suffix[1]}"` : '';
        return `<${tag}${attr}>${suffix ? text.slice(0, suffix.index) : text}</${tag}>\n`;
    };
    renderer.heading = (text, level) => aligned('h' + level, text);
    renderer.paragraph = text => {
        const opening = /^::::\s*\{\.(align-(?:left|center|right|justify))\}$/.exec(text);
        if (opening) return `<div class="${opening[1]}">`;
        if (text === '::::') return '</div>';
        return aligned('p', text);
    };
    return marked.parse(content, { renderer, async: false });
}

export function renderViewer(zip: AdmZip) {
    const raw = zip.readFile('manifest.json');
    if (!raw) throw new Error('Invalid MDZ file: missing manifest.json');
    const manifest = canonicalManifest(parseManifest(raw));
    const doc = manifest.document ?? {};
    const locales = manifest.content?.locales;
    const selected = Array.isArray(locales?.available)
        ? locales.available.find(item => item.tag?.toLowerCase() === locales.default?.toLowerCase())
        : undefined;
    const entryPoint = selected?.entry_point || manifest.content?.entry_point || 'document.md';
    const bytes = zip.readFile(entryPoint);
    if (!bytes) throw new Error(`Missing entry_point: ${entryPoint}`);
    const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const assets = new Map<string, string>();
    const mimeTypes = {
        '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
        '.svg': 'image/svg+xml', '.webp': 'image/webp', '.avif': 'image/avif',
    };
    for (const entry of zip.getEntries()) {
        if (!entry.entryName.startsWith('assets/') || entry.isDirectory) continue;
        const mime = mimeTypes[path.extname(entry.entryName).toLowerCase()] ?? 'application/octet-stream';
        assets.set(entry.entryName, `data:${mime};base64,${entry.getData().toString('base64')}`);
    }

    const title = escapeText(selected?.title || doc.title || 'Untitled');
    const authors = Array.isArray(doc.authors) ? doc.authors.map(a => a.name).join(', ') : 'Unknown';
    const modified = doc.modified ? new Date(doc.modified).toLocaleDateString() : '';
    const markdown = renderMarkdown(content, assets, manifest.security?.permissions?.allow_external_links === true);
    const icons = { images: '🖼️', video: '🎬', audio: '🎵', models: '📦', data: '📊', documents: '📄' };
    const sidebar = [];
    for (const [category, items] of Object.entries(manifest.assets ?? {})) {
        if (!Array.isArray(items)) continue;
        for (const item of items) {
            const data = assets.get(item.path);
            if (!data) continue;
            const name = escapeText(path.posix.basename(item.path));
            const icon = Object.hasOwn(icons, category) ? icons[category] : '📁';
            sidebar.push(`<a class="asset-item" href="${data}" download="${name}">${icon} ${name}</a>`);
        }
    }
    return `<!DOCTYPE html>
<html lang="${escapeText(selected?.tag || doc.language || 'und')}">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>MDZ Viewer</title>
    <style>
        :root {
            --primary: #2563eb;
            --bg: #0f172a;
            --surface: #1e293b;
            --text: #f1f5f9;
            --text-muted: #94a3b8;
            --border: #475569;
        }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
            font-family: 'Inter', system-ui, sans-serif;
            background: var(--bg);
            color: var(--text);
            line-height: 1.6;
            min-height: 100vh;
        }
        .header {
            background: var(--surface);
            border-bottom: 1px solid var(--border);
            padding: 1rem 2rem;
            display: flex;
            align-items: center;
            justify-content: space-between;
            position: sticky;
            top: 0;
            z-index: 100;
        }
        .logo {
            display: flex;
            align-items: center;
            gap: 0.75rem;
            font-size: 1.25rem;
            font-weight: 700;
        }
        .logo-icon {
            width: 36px;
            height: 36px;
            background: linear-gradient(135deg, var(--primary), #f59e0b);
            border-radius: 8px;
            display: flex;
            align-items: center;
            justify-content: center;
            font-weight: 800;
            font-size: 0.9rem;
        }
        .container { display: flex; height: calc(100vh - 65px); }
        .sidebar {
            width: 280px;
            background: var(--surface);
            border-right: 1px solid var(--border);
            padding: 1rem;
            overflow-y: auto;
        }
        .sidebar h3 {
            font-size: 0.75rem;
            text-transform: uppercase;
            letter-spacing: 0.05em;
            color: var(--text-muted);
            margin-bottom: 0.75rem;
        }
        .asset-item {
            display: block;
            color: inherit;
            text-decoration: none;
            padding: 0.5rem;
            background: #334155;
            border-radius: 6px;
            margin-bottom: 0.5rem;
            font-size: 0.85rem;
            cursor: pointer;
        }
        .asset-item:hover { background: var(--border); }
        .content {
            flex: 1;
            overflow-y: auto;
            padding: 2rem 4rem;
        }
        .meta {
            margin-bottom: 2rem;
            padding-bottom: 1.5rem;
            border-bottom: 1px solid var(--border);
        }
        .meta h1 { font-size: 2.5rem; margin-bottom: 0.5rem; }
        .meta-info { color: var(--text-muted); font-size: 0.9rem; }
        .markdown-content { max-width: 800px; }
        .markdown-content h1, .markdown-content h2, .markdown-content h3 { margin-top: 1.5rem; margin-bottom: 0.75rem; }
        .markdown-content h1 { font-size: 2rem; border-bottom: 1px solid var(--border); padding-bottom: 0.5rem; }
        .markdown-content h2 { font-size: 1.5rem; }
        .markdown-content h3 { font-size: 1.25rem; }
        .markdown-content p { margin-bottom: 1rem; }
        .markdown-content pre { background: var(--surface); padding: 1rem; border-radius: 8px; overflow-x: auto; margin: 1rem 0; }
        .markdown-content code { font-family: 'JetBrains Mono', monospace; }
        .markdown-content img { max-width: 100%; border-radius: 8px; margin: 1rem 0; }
        .markdown-content table { width: 100%; border-collapse: collapse; margin: 1rem 0; }
        .markdown-content th, .markdown-content td { padding: 0.75rem; border-bottom: 1px solid var(--border); text-align: left; }
        .markdown-content th { background: var(--surface); }
        .markdown-content blockquote { border-left: 4px solid var(--primary); padding: 0.5rem 1rem; margin: 1rem 0; background: var(--surface); }
        .markdown-content a { color: var(--primary); }
        .markdown-content ul, .markdown-content ol { margin: 1rem 0; padding-left: 1.5rem; }
        /* v1.1 Alignment classes */
        .align-left { text-align: left; }
        .align-center { text-align: center; }
        .align-right { text-align: right; }
        .align-justify { text-align: justify; }
    </style>
</head>
<body>
    <header class="header">
        <div class="logo">
            <div class="logo-icon">MDZ</div>
            <span id="docTitle">${title}</span>
        </div>
        <div id="docVersion" style="color: var(--text-muted);">v${escapeText(doc.version || '1.0.0')}</div>
    </header>
    <div class="container">
        <aside class="sidebar">
            <h3>Assets</h3>
            <div id="assetList">${sidebar.join('')}</div>
        </aside>
        <main class="content">
            <div class="meta">
                <h1 id="title">${title}</h1>
                <p id="description" style="color: var(--text-muted); font-size: 1.1rem;">${escapeText(doc.description)}</p>
                <div class="meta-info" id="metaInfo">${escapeText(authors)} &bull; ${escapeText(modified)}</div>
            </div>
            <article class="markdown-content" id="markdownContent">${markdown}</article>
        </main>
    </div>
</body>
</html>`;
}

async function viewCommand(file, options) {
    const spinner = ora('Loading MDZ file...').start();

    try {
        const filePath = path.resolve(file);

        if (!fs.existsSync(filePath)) {
            spinner.fail(chalk.red(`File not found: ${filePath}`));
            process.exit(1);
        }

        const html = renderViewer(new AdmZip(filePath));
        const port = parseInt(options.port) || 3000;
        const host = `127.0.0.1:${port}`;
        const server = http.createServer((req, res) => {
            if (req.headers.host !== host || req.url !== '/' || !['GET', 'HEAD'].includes(req.method)) {
                res.writeHead(404);
                res.end();
                return;
            }
            res.writeHead(200, {
                'Content-Type': 'text/html; charset=utf-8',
                'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
                'Referrer-Policy': 'no-referrer',
                'X-Content-Type-Options': 'nosniff',
                'Cache-Control': 'no-store',
            });
            res.end(html);
        });

        server.listen(port, '127.0.0.1', () => {
            spinner.succeed(chalk.green(`Viewer running at http://${host}`));
            console.log(chalk.gray('Press Ctrl+C to stop the server\n'));
            open(`http://${host}`);
        });

        // Handle shutdown
        process.on('SIGINT', () => {
            console.log(chalk.yellow('\nShutting down server...'));
            server.close();
            process.exit(0);
        });

    } catch (error) {
        spinner.fail(chalk.red(`Error: ${error.message}`));
        process.exit(1);
    }
}

export default viewCommand;
