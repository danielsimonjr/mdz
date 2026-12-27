// Accept the old spelling only on input. Keep the original object and bytes
// untouched for integrity checks, and reject ambiguous input.
export function canonicalManifest(manifest: Record<string, any>): Record<string, any> {
    if (!Object.hasOwn(manifest, 'mdx_version')) return manifest;
    if (Object.hasOwn(manifest, 'mdz_version')) {
        throw new Error('Duplicate version fields: mdz_version and mdx_version');
    }
    const { mdx_version, ...rest } = manifest;
    return { mdz_version: mdx_version, ...rest };
}
