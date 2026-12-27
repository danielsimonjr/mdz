# MDZ accessibility checks

Run the structural checker with Python 3.11 or later. For browser tests use
Node 24, the repository Bun version, and a local Chrome or Chromium binary.

```sh
python tests/accessibility/run_accessibility.py
bun install --frozen-lockfile --ignore-scripts
npm ci --prefix tests/accessibility --ignore-scripts
export CHROME_PATH="$(command -v chromium || command -v google-chrome)"
npm run test:a11y-real
```

The structural checker compares Markdown and manifest diagnostics with
23 fixture expectations. It includes authoring heuristics such as vague
link labels that a browser cannot reliably classify.

The browser command checks seven isolated HTML examples and 50 rendered
documents. The document suite combines the same 23 source cases with
27 more in `viewer-fixtures.json`. It creates in-memory archives, opens
them in the actual web component and checks the shadow DOM offline.
Axe runs with WCAG 2.0 through 2.2 A and AA tags and best practices.
Pa11y runs its axe integration at WCAG2AA. Expected rule IDs include
deliberately invalid examples. Unexpected passes and failures both fail
the test. Pa11y findings flagged for manual review are excluded from
the automatic verdict. Some tests also assert focus, keyboard activation,
reflow and semantic markup.

## Automated report

The migration run matched 23 structural cases, seven isolated HTML cases
and all 50 viewer cases on Linux Chromium. Counts include negative controls.
These checks provide regression coverage. Human review is still needed
for reading order, screen-reader announcements, caption quality, keyboard
workflows and the published conformance report. Track this in
[issue 45](https://github.com/danielsimonjr/mdz/issues/45).
