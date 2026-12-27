import fs from 'fs';
import path from 'path';
import chalk from 'chalk';
import ora from 'ora';
import AdmZip from 'adm-zip';
import { validArchivePath } from '@mdz-format/validation/archive';
import { localMembers } from '../lib/archive-output.js';

/** Apply the same §2.3 path policy used by validate and the archive writers. */
function validateEntryName(entryName) {
    return validArchivePath(entryName) ? null : 'invalid archive path';
}

/** --force must not write through symlinks or replace another hard link's bytes. */
function isInsideOutputDir(entryName, outputDir) {
    const root = path.resolve(outputDir);
    const target = path.resolve(root, entryName);
    if (target !== root && !target.startsWith(root + path.sep)) return false;
    let current = root;
    for (const component of ['', ...entryName.split('/')]) {
        current = path.join(current, component);
        const existing = fs.lstatSync(current, { throwIfNoEntry: false });
        if (!existing) break;
        if (existing.isSymbolicLink()) return false;
        if (!existing.isDirectory() && (!existing.isFile() || existing.nlink > 1)) return false;
    }
    return true;
}

async function extractCommand(file, output, options) {
    const spinner = ora('Extracting MDZ file...').start();

    try {
        const filePath = path.resolve(file);

        if (!fs.existsSync(filePath)) {
            spinner.fail(chalk.red(`File not found: ${filePath}`));
            process.exit(1);
        }

        // Determine output directory. Strip whichever of the two
        // accepted extensions the input carries; `path.basename(p, ext)`
        // is a no-op when the ext doesn't match, so this handles both
        // `.mdz` and the legacy `.mdx` (and any unrecognised extension
        // falls back to using the full basename).
        const ext = path.extname(file).toLowerCase();
        const baseName = (ext === '.mdz' || ext === '.mdx')
            ? path.basename(file, ext)
            : path.basename(file);
        const outputDir = output ? path.resolve(output) : path.resolve(baseName + '-extracted');

        // Check if output exists
        if (fs.existsSync(outputDir) && !options.force) {
            spinner.fail(chalk.red(`Output directory already exists: ${outputDir}`));
            console.log(chalk.yellow('Use --force to overwrite'));
            process.exit(1);
        }

        // Defense-in-depth: pre-extract scan rejects Zip-Slip vectors
        // before AdmZip touches the filesystem. The Rust binding has
        // an equivalent gate at `sanitize_archive_path`; the JS side
        // previously relied entirely on AdmZip's own handling, which
        // does not reject every variant (notably NUL bytes and
        // drive-letter prefixes).
        const zip = new AdmZip(filePath);
        const allEntries = zip.getEntries();
        const members = localMembers(allEntries);
        const fileNames = new Set(members.map(m => m.name));
        for (const e of allEntries) {
            const validationError = validateEntryName(e.entryName);
            if (validationError) {
                spinner.fail(
                    chalk.red(
                        `Refusing to extract: ${validationError} in entry '${e.entryName}'`,
                    ),
                );
                process.exit(1);
            }
            const parts = e.entryName.split('/');
            for (let i = 1; i < parts.length; i++) {
                if (fileNames.has(parts.slice(0, i).join('/'))) {
                    throw new Error(`File and directory paths collide: ${e.entryName}`);
                }
            }
            if (!isInsideOutputDir(e.entryName, outputDir)) {
                spinner.fail(
                    chalk.red(
                        `Refusing to extract: '${e.entryName}' resolves outside ${outputDir}`,
                    ),
                );
                process.exit(1);
            }
        }

        // Extract — only after every entry passed the pre-scan above.
        zip.extractAllTo(outputDir, options.force || false);

        spinner.succeed(chalk.green(`Extracted to: ${outputDir}`));

        // List extracted files (reuse the pre-scan list — already
        // validated, no need to re-fetch).
        console.log(chalk.cyan('\nExtracted files:'));
        const entries = allEntries;

        const tree = Object.create(null);
        for (const entry of entries) {
            if (!entry.isDirectory) {
                const parts = entry.entryName.split('/');
                let current = tree;
                for (let i = 0; i < parts.length - 1; i++) {
                    if (!current[parts[i]]) current[parts[i]] = Object.create(null);
                    current = current[parts[i]];
                }
                current[parts[parts.length - 1]] = entry.header.size;
            }
        }

        function printTree(obj, prefix = '') {
            const keys = Object.keys(obj).sort();
            keys.forEach((key, index) => {
                const isLast = index === keys.length - 1;
                const connector = isLast ? '└── ' : '├── ';
                const value = obj[key];

                if (typeof value === 'number') {
                    const size = value < 1024 ? `${value} B` :
                                 value < 1024 * 1024 ? `${(value / 1024).toFixed(1)} KB` :
                                 `${(value / (1024 * 1024)).toFixed(1)} MB`;
                    console.log(chalk.gray(`${prefix}${connector}`) + key + chalk.gray(` (${size})`));
                } else {
                    console.log(chalk.gray(`${prefix}${connector}`) + chalk.blue(key + '/'));
                    printTree(value, prefix + (isLast ? '    ' : '│   '));
                }
            });
        }

        printTree(tree);

        console.log(chalk.gray(`\nTotal files: ${entries.filter(e => !e.isDirectory).length}`));

    } catch (error) {
        spinner.fail(chalk.red(`Error: ${error.message}`));
        process.exit(1);
    }
}

export default extractCommand;
export { validateEntryName }; // exposed for unit tests
export { isInsideOutputDir }; // exposed for unit tests
