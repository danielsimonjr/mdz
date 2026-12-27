# Scientific paper template

This unsigned template demonstrates the [scientific paper profile](../../spec/profiles/scientific-paper-v1.json).
It includes a CSL-JSON bibliography, cross-references, synthetic CSV data,
a Python cell with cached output, and a data availability statement.

## Build and check

Run these commands in this directory after installing workspace dependencies.
The explicit file list places the manifest and manuscript first at the ZIP root.
Choose a fresh output filename when rebuilding.

```sh
(cd source && python -m zipfile -c ../paper.mdz manifest.json document.md assets references.json)
bun ../../cli/src/index.ts validate paper.mdz --profile scientific-paper-v1
```

The CLI checks required fields, extensions and file presence. The sample
author identifier is illustrative. Before submission, provide verifiable
author details, check the bibliography, sections and accessibility
requirements, and obtain the required signatures. The template makes no
WCAG claim. Replace the cached result and the data file's size and digest
whenever the underlying analysis changes.
