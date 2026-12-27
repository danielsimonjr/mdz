# Local paper conversion and revision measurements

Use Python 3.12+, Pandoc 3+, and Bun with the repository dependencies
installed. Run these commands from the repository root.

```sh
python tools/corpus-fetcher/test_corpus.py
```

The offline test generates three synthetic revisions, converts their LaTeX
and notebook cells, validates an archive with the CLI, and checks both
snapshot strategies. It also confirms that gaps in revision numbers do
not count as comparisons.

## Convert pinned inputs

Save a JSON list like this as `papers.json`. Replace the example metadata,
license, and paths with verified values for each source. Use modern
versioned arXiv IDs. Paths are relative to the list file. The notebook
is optional. Store source checksums and tool versions alongside your list
to reproduce the run. Archive IDs and timestamps vary between runs.

```json
[
  {
    "arxiv_id": "2601.00001v1",
    "title": "Example",
    "authors": ["Example Author"],
    "license": "https://creativecommons.org/licenses/by/4.0/",
    "source": "v1.tar.gz",
    "notebook": "v1.ipynb"
  },
  {
    "arxiv_id": "2601.00001v2",
    "title": "Example",
    "authors": ["Example Author"],
    "license": "https://creativecommons.org/licenses/by/4.0/",
    "source": "v2.tar.gz",
    "notebook": "v2.ipynb"
  }
]
```

```sh
python tools/corpus-fetcher/fetch_arxiv.py --list papers.json --out-dir converted --report report.json
bun cli/src/index.ts validate converted/2601.00001v1/2601.00001v1.mdz
bun tools/corpus-fetcher/measure.ts report.json converted > measurement.json
```

The list mode never queries arXiv. Each source tarball must contain a
main TeX file with a document class. Pandoc runs in sandbox mode. The
converter appends notebook content and cached outputs without executing
cells. Inspect the JSON report for conversion failures and warnings.
An empty batch or any failed conversion returns a nonzero exit code.
Retain the report with the matching output directory.

Packaging success alone does not establish visual fidelity. Open a real
archive in the viewer and compare the text, figures, equations, citations,
code and cached results to the original paper. External TeX includes,
figures and bibliography files may need manual integration. Record the
viewer version, source revision and discrepancies with the report.

## Interpret measurements

The measurement command compares only consecutive successful versions of
the same paper. It requires at least one such pair and verifies each patch
by reconstructing the newer Markdown exactly. The CLI applies its 20%
size rule in JavaScript string units with depth set to zero. Reported
storage totals use uncompressed UTF-8 bytes for the newer revisions,
excluding initial bases, attachments and ZIP overhead. Count distinct
papers separately from comparisons when assessing the 100-paper target.

For a live sample, replace `--list papers.json` with `--category cs.LG
--count 10`. Live search may yield fewer eligible papers or no revision
pairs. Metadata without a recognized license is skipped. Review rights
for each document, attachment and notebook separately before distribution.
