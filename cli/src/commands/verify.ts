/**
 * Verify command — cryptographic verification of an MDZ archive.
 *
 * Per ROADMAP Phase 3.1 this is the reference verifier for the MDZ v2.0
 * signature model. What it checks:
 *
 *   1. Archive structure: manifest.json is valid JSON, required fields
 *      present, mdz_version recognized.
 *   2. Integrity: manifest.security.integrity.manifest_checksum matches
 *      the digest of the canonical manifest excluding this field (§9.6).
 *   3. Signature chain (v2.0 §16):
 *      - At least one signature entry (if security.signatures declared).
 *      - Each link uses the domain-separated hash of the previous entry (§16).
 *      - Each entry's signer has a DID in the trust policy's allowlist
 *        (or is accepted as "untrusted" with a warning).
 *      - Signature values are unverified, and signed files fail closed.
 *   4. Legacy singular signature (v1.1): detected but unverified.
 *   5. Content-hash verification: if document.content_id is declared,
 *      the digest of the uncompressed entry_point file MUST match.
 *
 * Trust policy:
 *   - Default: warn on unknown signer DIDs, accept anyway (--trust-all).
 *   - --trust <keys.json>: only accept signers whose DID appears in the
 *     file. Every non-listed signature is an error.
 *   - --offline: skip DID resolution (signatures must be pre-verified by
 *     fetching the DID document out-of-band).
 *
 * Exit codes:
 *   0 — all checks pass AND archive carries cryptographically-verifiable
 *       signatures (or user passed --allow-unverified-signatures for an
 *       intentionally unsigned archive)
 *   1 — IO error
 *   2 — archive malformed (JSON parse failure, missing manifest)
 *   3 — signature / integrity verification failed; OR signatures are
 *       declared but cryptographic verification has not yet shipped
 *       (Phase 3.2 — refusing to lie about crypto status); OR archive is
 *       unsigned and `--allow-unverified-signatures` was not passed
 *
 * Non-scope in this starter:
 *   - Revocation URL fetching (listed in threat model T10 — Phase 3.2)
 *   - Actual cryptographic verification (Ed25519/RS256/ES256) — this
 *     implementation validates STRUCTURE of the signature chain; real
 *     crypto verification requires node's `crypto.verify` plus DID-
 *     document resolution, which is another 200 lines and warrants its
 *     own module. Until that lands, the verifier reports "structure OK,
 *     crypto-verify not yet implemented" — NOT "verified" — to avoid
 *     misleading users.
 */


import fs from 'fs';
import canonicalize from 'canonicalize';
import { manifestErrors } from '@mdz-format/validation';
import { legacyManifestErrors } from '@mdz-format/validation/legacy';
import { MATHTS_WORKBOOK, mathTSWorkbookErrors } from '@mdz-format/validation/profiles';
import { archiveErrors, assetFiles, byHashDigest, contentFiles, digestHex, manifestChecksumBytes, parseManifest, validArchivePath } from '@mdz-format/validation/archive';
import { localMembers } from '../lib/archive-output.js';
import { checkedEntryBytes, readArchiveBytes, readManifestBytes } from '../lib/archive-input.js';
import { canonicalManifest } from '../lib/manifest.js';
import path from 'path';
import crypto from 'crypto';
import AdmZip from 'adm-zip';
import chalk from 'chalk';
import ora from 'ora';

async function verifyCommand(inputPath, options) {
    const spinner = ora('Reading archive...').start();
    try {
        const absIn = path.resolve(inputPath);
        if (!fs.existsSync(absIn)) {
            spinner.fail(chalk.red(`File not found: ${absIn}`));
            process.exit(1);
        }
        const archive = readArchiveBytes(absIn);
        const zip = new AdmZip(archive);
        const entries = zip.getEntries();
        const manifestEntry = entries.find((e) => e.entryName === 'manifest.json');
        if (!manifestEntry) {
            spinner.fail(chalk.red('Missing manifest.json — not a valid MDZ archive'));
            process.exit(2);
        }
        let manifest, manifestBytes;
        try {
            const members = localMembers(entries);
            manifestBytes = readManifestBytes(manifestEntry);
            manifest = parseManifest(manifestBytes);
            const canonical = canonicalManifest(manifest);
            const legacy = /^1\./.test(canonical.mdz_version);
            const issues = legacy ? legacyManifestErrors(canonical) : manifestErrors(canonical);
            if (issues.length) throw new Error(issues.join('; '));
            const errors = archiveErrors(canonical, members, !legacy);
            if (errors.length) throw new Error(errors.join('; '));
            const decoder = new TextDecoder('utf-8', { fatal: true });
            if (canonical.document?.profile === MATHTS_WORKBOOK.id) {
                const issues = mathTSWorkbookErrors(manifest, members, archive.length);
                if (issues.length) throw new Error(issues.join('; '));
                decoder.decode(checkedEntryBytes(zip.getEntry(MATHTS_WORKBOOK.source)));
            }
            for (const file of contentFiles(canonical)) decoder.decode(checkedEntryBytes(zip.getEntry(file.path)));
        } catch (e) {
            spinner.fail(chalk.red(`Invalid archive: ${e.message}`));
            process.exit(2);
        }

        spinner.stop();

        const trustPolicy = loadTrustPolicy(options.trust);
        const report = runChecks(manifest, manifestBytes, entries, trustPolicy, options);
        printReport(report);

        process.exit(decideExitCode(report, options));
    } catch (error) {
        spinner.fail(chalk.red(`Error: ${error.message}`));
        if (error.stack) console.error(error.stack);
        process.exit(1);
    }
}

function loadTrustPolicy(trustPath) {
    if (!trustPath) return { trustAll: true, allowedDids: new Set() };
    const absTrust = path.resolve(trustPath);
    if (!fs.existsSync(absTrust)) {
        throw new Error(`Trust policy file not found: ${absTrust}`);
    }
    const parsed = JSON.parse(fs.readFileSync(absTrust, 'utf8'));
    const dids = new Set(
        Array.isArray(parsed.allowed_dids)
            ? parsed.allowed_dids
            : Array.isArray(parsed.dids)
              ? parsed.dids
              : [],
    );
    return { trustAll: false, allowedDids: dids };
}

function runChecks(manifest, manifestBytes, entries, trustPolicy, options) {
    const report = {
        passes: [],
        warnings: [],
        failures: [],
        // True when `security.signatures[]` is non-empty but the CLI has
        // not yet implemented cryptographic verification (Phase 3.2).
        // Surfaced separately from `failures` so tests of the structural
        // checks can still inspect the report cleanly; consumed by
        // `decideExitCode` to translate "structure looks fine but we
        // can't actually prove the bytes match" into a non-zero exit.
        cryptoVerifyPending: false,
        // True when the archive carries no signatures at all (neither
        // v2 chain nor legacy v1.1 singular). Default exit code in this
        // case is non-zero to prevent the caller from interpreting silence
        // as approval; pass `--allow-unverified-signatures` to opt in.
        unsigned: false,
    };

    try {
        checkStructure(canonicalManifest(manifest), report);
    } catch (error) {
        report.failures.push(error.message);
        return report;
    }
    verifyDigests(manifest, manifestBytes, entries, report);
    checkSignatures(manifest, trustPolicy, options, report);

    return report;
}

/**
 * Map a verification report + CLI options to a process exit code.
 * Pure: no I/O, no side effects. Exposed for unit tests that exercise
 * the "no, you can't claim verification when there is none" rule
 * without spawning the full CLI.
 *
 * Order of checks reflects severity:
 *   1. Hard failures (`report.failures`) → 3
 *   2. Signatures declared but crypto-verify not yet implemented → 3
 *   3. Archive unsigned and the user did NOT opt in → 3
 *   4. Otherwise → 0
 */
function decideExitCode(report, options) {
    if (report.failures.length > 0) return 3;
    if (report.cryptoVerifyPending) return 3;
    if (report.unsigned && !options.allowUnverifiedSignatures) return 3;
    return 0;
}

function checkStructure(manifest, report) {
    if (!manifest.mdz_version) {
        report.failures.push('manifest missing required field: mdz_version');
    } else {
        report.passes.push(`mdz_version: ${manifest.mdz_version}`);
    }
    if (!manifest.document) {
        report.failures.push('manifest missing required field: document');
    } else if (!manifest.document.id) {
        report.failures.push('manifest.document missing required field: id');
    } else {
        report.passes.push(`document.id: ${manifest.document.id}`);
    }
}

export function verifyDigests(manifest, manifestBytes, entries, report) {
    checkIntegrity(manifest, manifestBytes, report);
    checkContentId(manifest, entries, report);
    checkAssetHashes(manifest, entries, report);
    checkIncludeHashes(manifest, entries, report);
}

function checkIntegrity(manifest, manifestBytes, report) {
    const declared =
        manifest.security && manifest.security.integrity && manifest.security.integrity.manifest_checksum;
    if (!declared) {
        report.warnings.push('integrity.manifest_checksum not declared (archive is unsigned at the manifest level)');
        return;
    }
    const match = /^([a-z0-9]+):([a-f0-9]+)$/i.exec(declared);
    if (!match) {
        report.failures.push(`integrity.manifest_checksum has invalid format: ${declared}`);
        return;
    }
    const algo = match[1].toLowerCase();
    const expected = match[2].toLowerCase();
    // Only verify algorithms we can actually compute. Previously unknown
    // algorithms silently fell back to SHA-256, which would accidentally
    // pass for a lookalike hash of the right length. Reject explicitly.
    const supportedAlgos = new Set(['sha256', 'sha512', 'blake3']);
    if (!supportedAlgos.has(algo)) {
        report.failures.push(
            `integrity.manifest_checksum uses unsupported algorithm: ${algo} ` +
                `(supported: sha256, sha512, blake3)`,
        );
        return;
    }
    // v2 covers the original keys (even for a legacy spelling), omitting
    // only the digest itself. Keep v1's raw-byte reader unchanged.
    let bytes = manifestBytes;
    if (/^2\./.test(canonicalManifest(manifest).mdz_version)) {
        bytes = manifestChecksumBytes(manifest);
    }
    const hash = digestHex(algo, bytes);
    if (hash === expected) {
        report.passes.push(`integrity.manifest_checksum verifies (${algo})`);
    } else {
        report.failures.push(
            `integrity.manifest_checksum mismatch: declared ${expected.slice(0, 12)}…, computed ${hash.slice(0, 12)}…`,
        );
    }
}

function checkContentId(manifest, entries, report) {
    if (!manifest.document || !manifest.document.content_id) return;
    const entryPoint = (manifest.content && manifest.content.entry_point) || 'document.md';
    const contentEntry = entries.find((e) => e.entryName === entryPoint);
    if (!contentEntry) {
        report.failures.push(`content_id cannot be verified — entry_point ${entryPoint} missing`);
        return;
    }
    const result = verifyContentHash(manifest.document.content_id, contentEntry.getData());
    if (result.ok) {
        report.passes.push(`document.content_id verifies (${result.algo})`);
    } else {
        report.failures.push(result.message);
    }
}

function checkAssetHashes(manifest, entries, report) {
    const entryByName = new Map();
    for (const entry of entries) {
        entryByName.set(entry.entryName, entry);
        const digest = byHashDigest(entry.entryName);
        if (!digest) continue;
        const result = verifyContentHash(digest, entry.getData(), `content-addressed file ${entry.entryName}`);
        if (!result.ok) report.failures.push(result.message);
    }

    let checked = 0;
    for (const { asset, kind } of assetFiles(manifest)) {
        const path = asset.path;
        if (!path) continue;
        const entry = entryByName.get(path);
        if (!entry) {
            report.failures.push(`asset ${path} declared in manifest but file is missing from archive`);
            continue;
        }
        if (!asset.content_hash && (kind === 'asset' || kind === 'variants')) {
            report.warnings.push(`asset ${path} missing content_hash (§9)`);
        }
        // For v1.1 archives and transitional writers, verify the deprecated
        // alias too. Never let a second declaration hide a bad digest.
        for (const declared of new Set([asset.content_hash, asset.checksum])) {
            if (!declared) continue;
            const result = verifyContentHash(declared, entry.getData(), `asset ${path}`);
            if (result.ok) checked++;
            else report.failures.push(result.message);
        }
    }
    if (checked > 0) {
        report.passes.push(`asset content_hash verifies (${checked} asset${checked === 1 ? '' : 's'})`);
    }
}

/** §12.4 pins the complete file before fragment selection. Never fetch
 * external dependencies when inspecting a local archive. */
function checkIncludeHashes(manifest, entries, report) {
    const includes = manifest.content?.includes;
    if (!Array.isArray(includes)) return;
    const byName = new Map();
    for (const entry of entries) byName.set(entry.entryName, entry);
    const pins = new Map();
    for (const declaration of includes) {
        if (typeof declaration?.target !== 'string') continue;
        const [target] = declaration.target.split('#', 1);
        const pin = declaration.content_hash;
        if (pin && pins.has(target) && pins.get(target) !== pin) {
            report.failures.push(`Conflicting include hashes: ${target}`);
            continue;
        }
        if (pin) pins.set(target, pin);
        if (/^(mdz|https):\/\//i.test(target)) {
            if (pin) report.warnings.push(`External include digest not verified offline: ${target}`);
            continue;
        }
        if (!validArchivePath(target) || target.endsWith('/') || !byName.has(target)) {
            report.failures.push(`Invalid or missing local include: ${target}`);
            continue;
        }
        if (!pin) continue;
        const result = verifyContentHash(pin, byName.get(target).getData(), `include ${target}`);
        if (result.ok) report.passes.push(`include ${target} verifies (${result.algo})`);
        else report.failures.push(result.message);
    }
}

function checkSignatures(manifest, trustPolicy, options, report) {
    const signatures = manifest.security && manifest.security.signatures;
    if (Array.isArray(signatures) && signatures.length > 0) {
        verifySignatureChain(signatures, trustPolicy, options, report);
        // Until Ed25519/RS256/ES256 verification ships (Phase 3.2), refuse
        // to imply success: the chain *structure* may be correct while the
        // signature *bytes* are forged or grafted. Flag the report so
        // `decideExitCode` translates this into a non-zero exit.
        report.cryptoVerifyPending = true;
        report.warnings.push(
            'Structural signature-chain verification only; cryptographic ' +
                'signature-value verification (Ed25519/RS256/ES256) is Phase 3.2 — ' +
                "this command does NOT yet prove the archive wasn't tampered with.",
        );
        return;
    }
    // Check legacy v1.1 singular signature
    const legacy = manifest.security && manifest.security.signature;
    if (legacy) {
        // Legacy singular signature is structurally present but, like the
        // v2 chain, is not yet cryptographically verified by this CLI.
        report.cryptoVerifyPending = true;
        report.warnings.push(
            'Archive uses legacy v1.1 security.signature (singular); full chain verification unavailable',
        );
        if (legacy.signed_by) {
            report.passes.push(`legacy signature signed_by: ${legacy.signed_by}`);
        }
    } else {
        // Archive is unsigned. Surface as a warning so the report stays
        // readable; gate the exit code on `--allow-unverified-signatures`
        // so a CI script that pipes `mdz verify` into `&&` cannot mistake
        // silence for approval.
        report.unsigned = true;
        report.warnings.push(
            'No signatures declared — archive is unsigned. Pass ' +
                '--allow-unverified-signatures to acknowledge this is intentional.',
        );
    }
}

/**
 * Compute the v2 sig-chain prev_signature hash input — the
 * domain-separated, canonically-encoded previous entry. Returns the
 * lowercase hex SHA-256 (without the `sha256:` algorithm prefix).
 *
 * Domain tag (`mdz-sig-chain-v2|`) ensures that even if the body bytes
 * collide with bytes used by some unrelated protocol, the hash inputs
 * cannot be confused. The prefixed colon separator avoids ambiguity
 * with the algorithm-prefix syntax used elsewhere in the manifest.
 *
 * Canonical JSON: keys sorted lexicographically, no whitespace, UTF-8.
 * The minimal JCS subset is sufficient because the four fields
 * (`algorithm`, `created`, `signature`, `signer_did`) are all simple
 * strings — no nested objects, numbers, or unicode normalisation
 * concerns. Missing fields encode as the empty string so a partially-
 * populated entry still has a deterministic chain anchor (and the
 * verifier surfaces the missing-field as a separate warning).
 */
function sigChainPrevHashV2(prev) {
    const canon = {
        algorithm: typeof prev.algorithm === 'string' ? prev.algorithm : '',
        signature: typeof prev.signature === 'string' ? prev.signature : '',
        signer_did: prev.signer && typeof prev.signer.did === 'string' ? prev.signer.did : '',
        timestamp: typeof prev.timestamp === 'string' ? prev.timestamp : '',
    };
    const canonicalJson = canonicalize(canon);
    const input = Buffer.concat([
        Buffer.from('mdz-sig-chain-v2|', 'utf8'),
        Buffer.from(canonicalJson, 'utf8'),
    ]);
    return crypto.createHash('sha256').update(input).digest('hex');
}

function verifyContentHash(declared, contentBytes, field = 'document.content_id') {
    const match = /^([a-z0-9]+):([a-f0-9]+)$/i.exec(declared);
    if (!match) {
        return { ok: false, message: `${field} has invalid format: ${declared}` };
    }
    const algoToken = match[1].toLowerCase();
    const expected = match[2].toLowerCase();
    if (!['sha256', 'sha512', 'blake3'].includes(algoToken)) {
        return { ok: false, message: `unsupported ${field} algorithm: ${algoToken}` };
    }
    const computed = digestHex(algoToken, contentBytes);
    if (computed === expected) return { ok: true, algo: algoToken };
    return {
        ok: false,
        message: `${field} mismatch: declared ${expected.slice(0, 12)}…, computed ${computed.slice(0, 12)}…`,
    };
}

function verifySignatureChain(signatures, trustPolicy, options, report) {
    // Invariant 1: entry 0 should NOT have a prev_signature (it's the root).
    if (signatures[0].prev_signature) {
        report.warnings.push(
            'signatures[0] has prev_signature set; the first entry should be the chain root (no prev).',
        );
    }

    // Invariant 2: every entry i>0 must have prev_signature and it must
    // match the domain-separated hash of the previous entry's identifying
    // fields (spec §16.3, v2 chain construction). Hashing only the opaque
    // signature bytes — the v1 construction — was vulnerable to a graft
    // attack: an attacker could lift entry[i-1]'s signature off a
    // different document and the chain would still link. v2 binds the
    // hash to the prior entry's algorithm + signer.did + signature +
    // created and prefixes the input with a domain tag so the same bytes
    // can never be reused as a prev-image of a different protocol step.
    for (let i = 1; i < signatures.length; i++) {
        const prev = signatures[i - 1];
        const curr = signatures[i];
        if (!curr.prev_signature) {
            report.failures.push(
                `signatures[${i}] missing prev_signature (breaks chain integrity)`,
            );
            continue;
        }
        const expectedPrevHash = 'sha256:' + sigChainPrevHashV2(prev);
        if (curr.prev_signature === expectedPrevHash) {
            report.passes.push(`signatures[${i}].prev_signature chains correctly`);
        } else {
            report.failures.push(
                `signatures[${i}].prev_signature does not match hash of signatures[${i - 1}]`,
            );
        }
    }

    // Invariant 3: algorithm in the allowed set (Ed25519, RS256, ES256).
    const allowedAlgs = new Set(['Ed25519', 'RS256', 'ES256']);
    for (let i = 0; i < signatures.length; i++) {
        const s = signatures[i];
        if (!allowedAlgs.has(s.algorithm)) {
            const algDisplay = s.algorithm ? JSON.stringify(s.algorithm) : '(missing)';
            report.failures.push(
                `signatures[${i}].algorithm ${algDisplay} not in allowed set (Ed25519, RS256, ES256)`,
            );
        }
    }

    // Invariant 4: trust policy — every signer's DID should be in the
    // allowlist (unless --trust-all / no trust file was provided).
    for (let i = 0; i < signatures.length; i++) {
        const s = signatures[i];
        const did = s.signer && s.signer.did;
        if (!did) {
            report.warnings.push(`signatures[${i}] signer has no DID — identity unverifiable`);
            continue;
        }
        if (trustPolicy.trustAll) {
            report.warnings.push(`signatures[${i}] signer ${did} is not on any trust list (--trust-all)`);
        } else if (!trustPolicy.allowedDids.has(did)) {
            report.failures.push(`signatures[${i}] signer ${did} is NOT in the trust policy`);
        } else {
            report.passes.push(`signatures[${i}] signer ${did} is trusted`);
        }
    }
}

function printReport(report) {
    const total = report.passes.length + report.warnings.length + report.failures.length;
    console.log();
    console.log(chalk.bold('Verification report'));
    console.log(chalk.gray('─'.repeat(60)));
    for (const p of report.passes) console.log(chalk.green('  ✓ ') + p);
    for (const w of report.warnings) console.log(chalk.yellow('  ⚠ ') + w);
    for (const f of report.failures) console.log(chalk.red('  ✗ ') + f);
    console.log(chalk.gray('─'.repeat(60)));
    console.log(
        `  ${chalk.green(report.passes.length + ' pass')}, ` +
            `${chalk.yellow(report.warnings.length + ' warn')}, ` +
            `${chalk.red(report.failures.length + ' fail')} ` +
            `(${total} checks)`,
    );
    if (report.failures.length > 0) {
        console.log();
        console.log(chalk.red.bold('  VERIFICATION FAILED'));
    } else if (report.warnings.length > 0) {
        console.log();
        console.log(chalk.yellow('  Structural checks OK; review warnings above.'));
    } else {
        console.log();
        console.log(chalk.green.bold('  Structural verification passed.'));
    }
}

export default verifyCommand;
export { runChecks }; // exposed for unit tests
export { decideExitCode }; // exposed for unit tests
export { sigChainPrevHashV2 }; // exposed for unit tests + parity
