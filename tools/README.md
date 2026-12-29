# Repository tools

Helper scripts that sit outside the shipped packages. Nothing in this
directory is published; CI and the release checklist call these scripts
directly by path, so keep them where they are.

## `build_spec_release.py`

Builds and self-verifies the offline MDZ v2.0 specification review kit
(`spec-v2.0.0-rc.1`). It packages only the files it lists explicitly
(spec, schemas, grammar, examples, conformance fixtures, governance and
security docs), fixes ZIP metadata for reproducibility, and reads the
result back byte-for-byte to verify it.

```sh
python tools/build_spec_release.py --output dist/spec
```

CI runs it twice and diffs the outputs to prove the build is
deterministic (`.github/workflows/ci.yml`, spec-release job). The
release procedure lives in `spec/RELEASE-v2.0.md`.

## `corpus-fetcher/`

Local paper conversion and revision-measurement harness. See
[`corpus-fetcher/README.md`](corpus-fetcher/README.md) for the full
workflow.

- `fetch_arxiv.py` — TOS-compliant arXiv fetcher with permissive-license
  filtering (Phase 4.3 corpus groundwork).
- `measure.ts` — consecutive-revision measurements for the delta-storage
  target (Phase 4.5).
- `test_corpus.py` — offline synthetic-revision test: converts LaTeX and
  notebook cells, validates an archive with the CLI, and checks both
  snapshot strategies. CI runs it.

## `icons/`

Shared icon generator. `build.mjs` rasterizes the single vector source
`mdz.svg` with the editor's locked `sharp` into every shipped icon set:
browser-extension icons (16/48/128 px), the editor's
`build-resources/icon.png` (512 px), and the Windows `.ico`. Regenerate
after editing `mdz.svg`:

```sh
node tools/icons/build.mjs
```
