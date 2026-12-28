/**
 * Validate command - Validates MDZ file structure and manifest
 */

import fs from 'fs';
import { canonicalManifest } from '../lib/manifest.js';
import path from 'path';
import chalk from 'chalk';
import ora from 'ora';
import AdmZip from 'adm-zip';
import { marked } from 'marked';
import { builtinProfile, profileErrors, MATHTS_WORKBOOK, mathTSWorkbookErrors } from '@mdz-format/validation/profiles';
import { manifestErrors } from '@mdz-format/validation';
import { legacyManifestErrors } from '@mdz-format/validation/legacy';
import { historyGraphErrors } from '@mdz-format/validation/history';
import { archiveErrors, assetFiles, byHashDigest, contentFiles, parseManifest, supportFiles } from '@mdz-format/validation/archive';
import { localMembers } from '../lib/archive-output.js';
import { verifyDigests } from './verify.js';
import { buildReport as buildA11yReport } from '../lib/a11y.js';

// Validation result types
const Level = {
    ERROR: 'error',
    WARNING: 'warning',
    INFO: 'info'
};

class MDZValidator {

  entries: any;

  errors: any;

  filePath: any;

  info: any;

  manifest: any;

  warnings: any;

  zip: any;

    constructor(filePath) {
        this.filePath = filePath;
        this.errors = [];
        this.warnings = [];
        this.info = [];
        this.zip = null;
        this.manifest = null;
        this.entries = [];
    }

    addIssue(level, message, details = null) {
        const issue = { message, details };
        switch (level) {
            case Level.ERROR:
                this.errors.push(issue);
                break;
            case Level.WARNING:
                this.warnings.push(issue);
                break;
            case Level.INFO:
                this.info.push(issue);
                break;
        }
    }

    async validate(requestedProfile?: { id?: string }) {
        // 1. Check file exists
        if (!fs.existsSync(this.filePath)) {
            this.addIssue(Level.ERROR, `File not found: ${this.filePath}`);
            return this.getResults();
        }

        // A declared profile is discoverable only after reading the manifest.
        // An explicit profile lets us enforce its limits before opening the ZIP.
        const requestedWorkbook = requestedProfile?.id === MATHTS_WORKBOOK.id;
        const archiveSize = fs.statSync(this.filePath).size;
        if (requestedWorkbook && archiveSize > MATHTS_WORKBOOK.maxBytes) {
            this.addIssue(Level.ERROR, 'MathTS workbook ZIP exceeds 32 MiB');
            return this.getResults();
        }

        // 2. Check the ZIP headers before reading or decoding any content.
        let members;
        try {
            this.zip = new AdmZip(this.filePath);
            this.entries = this.zip.getEntries();
            members = localMembers(this.entries);
        } catch (e) {
            this.addIssue(Level.ERROR, 'Not a valid ZIP archive', e.message);
            return this.getResults();
        }

        const manifestEntry = this.entries.find(e => e.entryName === 'manifest.json');
        if (!manifestEntry) {
            this.addIssue(Level.ERROR, 'Missing required file: manifest.json');
            return this.getResults();
        }

        if (requestedWorkbook && manifestEntry.header.size > MATHTS_WORKBOOK.maxManifestBytes) {
            this.addIssue(Level.ERROR, 'MathTS workbook manifest exceeds 64 KiB');
            return this.getResults();
        }

        let raw, bytes;
        try {
            bytes = manifestEntry.getData();
            raw = parseManifest(bytes);
            this.manifest = canonicalManifest(raw);
        } catch (error) {
            this.addIssue(Level.ERROR, 'Invalid manifest.json', error.message);
            return this.getResults();
        }

        const legacy = /^1\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?$/.test(this.manifest.mdz_version);
        const issues = legacy ? legacyManifestErrors(this.manifest) : manifestErrors(this.manifest);
        for (const issue of issues) this.addIssue(Level.ERROR, `Invalid manifest.json: ${issue}`);
        if (issues.length) return this.getResults();
        const workbook = requestedWorkbook || this.manifest.document?.profile === MATHTS_WORKBOOK.id;
        if (workbook) {
            // Use the raw wire names, not a normalized legacy manifest. This
            // check also runs when another profile was requested explicitly.
            const errors = mathTSWorkbookErrors(raw, members, archiveSize);
            for (const message of errors) this.addIssue(Level.ERROR, 'MathTS workbook: ' + message);
            if (errors.length) return this.getResults();
            this.addIssue(Level.WARNING,
                'Partial profile check for MathTS Workbook. Use MathTS to check the ZIP envelope, ' +
                'YAML, dependencies, chart references and generated preview.');
        }
        const structural = archiveErrors(this.manifest, members, !legacy);
        if (!legacy && !structural.length) {
            const graphPath = this.manifest.history?.graph_file;
            if (graphPath) {
                try {
                    const entry = this.entries.find(e => e.entryName === graphPath);
                    const graph = parseManifest(entry.getData());
                    for (const issue of historyGraphErrors(graph)) structural.push(`${graphPath}: ${issue}`);
                } catch (error) {
                    structural.push(`Invalid history graph ${graphPath}: ${error.message}`);
                }
            }
        }
        for (const issue of structural) this.addIssue(Level.ERROR, issue);
        this.checkCommonIssues(members.map(m => m.name));
        if (structural.length) return this.getResults();

        try {
            if (workbook) {
                const entry = this.zip.getEntry(MATHTS_WORKBOOK.source);
                const source = entry.getData();
                if (bytes.length !== manifestEntry.header.size || source.length !== entry.header.size) {
                    throw new Error('MathTS workbook manifest or source size mismatch');
                }
                try {
                    new TextDecoder('utf-8', { fatal: true }).decode(source);
                } catch {
                    throw new Error(`Expected valid UTF-8 in ${MATHTS_WORKBOOK.source}`);
                }
            }
            for (const { path } of contentFiles(this.manifest)) this.validateMarkdownContent(path);
            this.validateAssets();
            const report = { passes: [], warnings: [], failures: [] };
            verifyDigests(raw, bytes, this.entries, report);
            for (const message of report.failures) this.addIssue(Level.ERROR, message);
            for (const message of report.warnings) {
                if (!message.startsWith('integrity.manifest_checksum not declared')) this.addIssue(Level.WARNING, message);
            }
        } catch (error) {
            this.addIssue(Level.ERROR, `Cannot read archive content: ${error.message}`);
        }
        return this.getResults();
    }

    validateAssets() {
        const manifestedPaths = new Set(supportFiles(this.manifest).map(file => file.path));
        const digests = new Set<string>();
        for (const { asset, category, kind } of assetFiles(this.manifest)) {
            manifestedPaths.add(asset.path);
            if (asset.content_hash) digests.add(asset.content_hash);
            if (asset.checksum) digests.add(asset.checksum);
            if (kind === 'asset') {
                if (!asset.path.startsWith(`assets/${category}/`) && !asset.path.startsWith('assets/by-hash/')) {
                    this.addIssue(Level.WARNING, `Asset path should be under assets/${category}/`, asset.path);
                }
                if (!asset.mime_type) this.addIssue(Level.WARNING, `Asset missing mime_type: ${asset.path}`);
                if (asset.size_bytes === undefined) this.addIssue(Level.INFO, `Asset missing size_bytes: ${asset.path}`);
                if (category === 'images' && !asset.alt_text) {
                    this.addIssue(Level.INFO, `Image missing alt_text: ${asset.path}`);
                }
            }
            if (asset.size_bytes !== undefined) {
                const entry = this.zip.getEntry(asset.path);
                if (entry && entry.header.size !== asset.size_bytes) {
                    this.addIssue(Level.ERROR, `Asset size mismatch for ${asset.path}`,
                        `Manifest: ${asset.size_bytes}, Actual: ${entry.header.size}`);
                }
            }
        }
        for (const entry of this.entries) {
            if (entry.entryName.startsWith('assets/') && !entry.isDirectory && !manifestedPaths.has(entry.entryName)) {
                // verifyDigests checks both copies against the same digest.
                const digest = byHashDigest(entry.entryName);
                if (digest && digests.has(digest)) continue;
                this.addIssue(Level.WARNING, `Orphaned asset (not in manifest): ${entry.entryName}`);
            }
        }
    }

    validateMarkdownContent(entryPoint) {
        const entry = this.entries.find(e => e.entryName === entryPoint);
        if (!entry) return;

        let content;
        try {
            const bytes = entry.getData();
            if (bytes.length !== entry.header.size) throw new Error('Uncompressed size mismatch');
            content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        } catch (error) {
            this.addIssue(Level.ERROR, `Cannot read UTF-8 content: ${entryPoint}`, error.message);
            return;
        }

        // Interpret Markdown first so code examples and cached output never
        // become asset references, and image titles stay out of file paths.
        const referenced = new Set<string>();
        marked.walkTokens(marked.lexer(content), token => {
            if (token.type === 'image') referenced.add(token.href);
            if (token.type !== 'text' || ("tokens" in token && token.tokens?.length)) return;
            const directive = /^\s*::(?:video|audio|model|data|embed)\[[^\]\n]*\]\{[^}\n]*?\bsrc=(["'])(.*?)\1/gm;
            for (const match of token.raw.matchAll(directive)) referenced.add(match[2]);
        });
        for (const assetPath of referenced) {
            if (!assetPath || /^https?:\/\//i.test(assetPath)) continue;
            if (!this.entries.some(e => e.entryName === assetPath && !e.isDirectory)) {
                this.addIssue(Level.ERROR, `Referenced asset not found: ${assetPath}`);
            }
        }
    }

    checkCommonIssues(fileNames) {
        // Check for hidden/system files
        for (const fileName of fileNames) {
            if (fileName.startsWith('.') || fileName.includes('/.')) {
                this.addIssue(Level.INFO, `Hidden file in archive: ${fileName}`);
            }
            if (fileName.includes('__MACOSX') || fileName.includes('.DS_Store') || fileName.includes('Thumbs.db')) {
                this.addIssue(Level.WARNING, `System file in archive: ${fileName}`);
            }
        }

        // Check for large uncompressed files
        for (const entry of this.entries) {
            if (!entry.isDirectory && entry.header.size > 10 * 1024 * 1024) { // 10MB
                this.addIssue(Level.INFO,
                    `Large file: ${entry.entryName}`,
                    `Size: ${(entry.header.size / (1024 * 1024)).toFixed(1)} MB`
                );
            }
        }
    }

    /**
     * Resolve a dotted path against `this.manifest`. Returns `undefined`
     * if any segment is missing. Used by validateProfile() to check the
     * `required_manifest_fields` list against the loaded manifest.
     */
    getManifestPath(dottedPath) {
        const segments = dottedPath.split('.');
        let cur = this.manifest;
        for (const seg of segments) {
            if (cur == null || typeof cur !== 'object' || !Object.hasOwn(cur, seg)) return undefined;
            cur = cur[seg];
        }
        return cur;
    }

    /**
     * Validate the loaded manifest against a profile JSON. Profiles
     * declare `required_manifest_fields` (dotted paths) and
     * `required_extensions` (entries that MUST appear in
     * `manifest.content.extensions`). Missing requirements surface as
     * Level.ERROR; missing recommendations surface as Level.WARNING.
     *
     * Built-in profiles: `core`, `mdz-core`, `advanced`, `mdz-advanced`,
     * `scientific-paper`, `api-reference`, `mathts-workbook`. Pass `path/to/profile.json`
     * for a custom profile.
     */
    validateProfile(profile) {
        const issues = profileErrors(profile);
        if (issues.length) {
            for (const issue of issues) this.addIssue(Level.ERROR, 'Invalid profile: ' + issue);
            return;
        }
        for (const field of profile.required_manifest_fields ?? []) {
            const value = this.getManifestPath(field);
            if (value === undefined || value === null) {
                this.addIssue(
                    Level.ERROR,
                    `Profile '${profile.name}' requires manifest field '${field}'`
                );
            }
        }
        for (const field of profile.recommended_manifest_fields ?? []) {
            if (this.getManifestPath(field) === undefined) {
                this.addIssue(
                    Level.WARNING,
                    `Profile '${profile.name}' recommends manifest field '${field}'`
                );
            }
        }
        const declaredExtensions = Array.isArray(this.manifest?.content?.extensions)
            ? this.manifest.content.extensions : [];
        for (const ext of profile.required_extensions ?? []) {
            if (!declaredExtensions.includes(ext)) {
                this.addIssue(
                    Level.ERROR,
                    `Profile '${profile.name}' requires extension '${ext}' in content.extensions`
                );
            }
        }
        for (const ext of profile.forbidden_extensions ?? []) {
            if (declaredExtensions.includes(ext)) {
                this.addIssue(Level.ERROR, `Profile '${profile.name}' forbids extension '${ext}'`);
            }
        }
        for (const file of profile.required_files ?? []) {
            if (!this.entries.some(entry => !entry.isDirectory && entry.entryName === file.path)) {
                this.addIssue(Level.ERROR, `Profile '${profile.name}' requires file '${file.path}'`);
            }
        }
        const partial = profile.required_sections?.length || profile.validation_rules?.length ||
            Object.keys(profile.signature_requirements ?? {}).length;
        if (profile.id === MATHTS_WORKBOOK.id) {
            // validate() always enforces a declared workbook profile. A
            // separate explicit check must also reject a different profile.
            if (this.manifest.document?.profile !== MATHTS_WORKBOOK.id) {
                this.addIssue(Level.ERROR, 'MathTS Workbook requires document.profile = ' + MATHTS_WORKBOOK.id);
            }
            return;
        }
        if (partial) {
            this.addIssue(Level.WARNING,
                'Partial profile check covers fields, extensions and required file presence only. ' +
                'Review sections, domain rules and signature requirements separately.');
        }
        this.addIssue(Level.INFO, `Validated against profile: ${profile.name} (${profile.id})`);
    }

    // Resolve recognized URIs locally. A custom profile is an explicit file path.
    loadProfile(spec) {
        const bundled = builtinProfile(spec);
        if (bundled) return bundled;
        if (/^[a-z][a-z0-9+.-]*:\/\//i.test(spec)) return null;
        try {
            return JSON.parse(fs.readFileSync(path.resolve(spec), 'utf8'));
        } catch {
            return null;
        }
    }

    getResults() {
        return {
            valid: this.errors.length === 0,
            errors: this.errors,
            warnings: this.warnings,
            info: this.info,
            summary: {
                errors: this.errors.length,
                warnings: this.warnings.length,
                info: this.info.length
            }
        };
    }
}

async function validateCommand(file, options) {
    const spinner = ora('Validating MDZ file...').start();

    try {
        const filePath = path.resolve(file);
        const validator = new MDZValidator(filePath);
        // Resolve a `--profile` flag up-front so a bogus name surfaces
        // even when manifest.json is malformed (a typo in `--profile`
        // is a CLI-input error, not contingent on archive validity).
        let profile = null;
        if (options?.profile) {
            profile = validator.loadProfile(options.profile);
            if (!profile) {
                validator.addIssue(
                    Level.ERROR,
                    `Profile not found: ${options.profile}`,
                );
            }
        }
        await validator.validate(profile);
        // Field-existence checks need a parsed manifest. Skip silently
        // when manifest parse failed — the structural-validation error
        // already explains why.
        if (profile && validator.manifest) {
            validator.validateProfile(profile);
        }

        // --a11y-report: write the WCAG sidecar JSON. Runs against the
        // archive's primary entry-point + every declared locale. The
        // sidecar is independent of the validation pass/fail verdict
        // (a fully-valid archive can still have a11y violations) so we
        // emit it before computing results.
        // Never read a rejected workbook's preview again for a sidecar.
        const workbook = profile?.id === MATHTS_WORKBOOK.id || validator.manifest?.document?.profile === MATHTS_WORKBOOK.id;
        if (options?.a11yReport && validator.manifest && !(workbook && validator.errors.length)) {
            const sidecarPath = typeof options.a11yReport === 'string'
                ? options.a11yReport
                : path.join(path.dirname(filePath), `${path.basename(filePath)}.a11y.json`);
            const scans = collectA11yScans(validator);
            const report = buildA11yReport(scans, validator.manifest);
            fs.writeFileSync(sidecarPath, JSON.stringify(report, null, 2) + '\n', 'utf-8');
            // Note this on the validator's info channel so the
            // existing report layout shows it without a separate
            // chalk block.
            validator.addIssue(
                Level.INFO,
                `a11y sidecar written to ${path.basename(sidecarPath)}`,
                `${report.summary.total} violations across ${scans.length} scanned file(s)`,
            );
        }

        const results = validator.getResults();

        spinner.stop();

        // Display header
        console.log('\n' + chalk.cyan('╔═══════════════════════════════════════════════════════════╗'));
        console.log(chalk.cyan('║') + '  ' + chalk.bold.white('MDZ Validation Report') + '                                    ' + chalk.cyan('║'));
        console.log(chalk.cyan('╚═══════════════════════════════════════════════════════════╝'));

        console.log(`\n${chalk.white('File:')} ${path.basename(filePath)}`);

        // Overall result
        if (results.valid) {
            console.log(chalk.green.bold('\n✓ Document is valid\n'));
        } else {
            console.log(chalk.red.bold('\n✗ Document has validation errors\n'));
        }

        // Display errors
        if (results.errors.length > 0) {
            console.log(chalk.red.bold(`Errors (${results.errors.length}):`));
            console.log(chalk.gray('───────────────────────────────────────'));
            for (const error of results.errors) {
                console.log(chalk.red('  ✗ ') + error.message);
                if (error.details && options.verbose) {
                    console.log(chalk.gray(`    └── ${error.details}`));
                }
            }
            console.log('');
        }

        // Display warnings
        if (results.warnings.length > 0) {
            console.log(chalk.yellow.bold(`Warnings (${results.warnings.length}):`));
            console.log(chalk.gray('───────────────────────────────────────'));
            for (const warning of results.warnings) {
                console.log(chalk.yellow('  ⚠ ') + warning.message);
                if (warning.details && options.verbose) {
                    console.log(chalk.gray(`    └── ${warning.details}`));
                }
            }
            console.log('');
        }

        // Display info (only in verbose mode)
        if (options.verbose && results.info.length > 0) {
            console.log(chalk.blue.bold(`Info (${results.info.length}):`));
            console.log(chalk.gray('───────────────────────────────────────'));
            for (const info of results.info) {
                console.log(chalk.blue('  ℹ ') + info.message);
                if (info.details) {
                    console.log(chalk.gray(`    └── ${info.details}`));
                }
            }
            console.log('');
        }

        // Summary
        console.log(chalk.gray('───────────────────────────────────────'));
        console.log(`${chalk.white('Summary:')} ` +
            chalk.red(`${results.summary.errors} errors`) + ', ' +
            chalk.yellow(`${results.summary.warnings} warnings`) + ', ' +
            chalk.blue(`${results.summary.info} info`)
        );
        console.log('');

        // Exit with error code if invalid
        if (!results.valid && !options.noExit) {
            process.exit(1);
        }

        return results;

    } catch (error) {
        spinner.fail(chalk.red(`Error: ${error.message}`));
        if (!options.noExit) {
            process.exit(1);
        }
        throw error;
    }
}

/** Scan each canonical entry point once. Legacy locale arrays used inferred filenames. */
function collectA11yScans(validator) {
    const files = contentFiles(validator.manifest);
    const oldLocales = validator.manifest?.content?.locales;
    const primary = files[0].path;
    if (Array.isArray(oldLocales) && typeof primary === 'string') {
        const ext = path.posix.extname(primary);
        const stem = primary.slice(0, primary.length - ext.length);
        for (const locale of oldLocales) {
            if (typeof locale === 'string' && locale) files.push({ path: `${stem}.${locale}${ext}`, locale });
        }
    }
    const scans = [];
    for (const file of files) {
        const entry = validator.entries.find(e => e.entryName === file.path);
        if (entry) scans.push({ ...file, content: entry.getData().toString('utf-8') });
    }
    return scans;
}

export default validateCommand;
export { MDZValidator };
export { collectA11yScans };
