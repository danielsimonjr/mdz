# Transfer an Overleaf project offline

Use Python 3.12+ and Pandoc 3+ from the repository root. These commands
create new local files and refuse to overwrite existing outputs.

```sh
python -m integrations.overleaf.project export paper.mdz project.zip
python -m integrations.overleaf.project import edited.zip revised.mdz --main main.tex
```

1. Export a document with a Markdown entry point. Open the ZIP and review
   `main.tex` and the referenced figures before sharing it.
2. In Overleaf, choose **New Project** and **Upload Project**, then choose
   the ZIP. Select `main.tex` as the main document and compile. Check
   equations, citations, figures, and cached cell output.
3. Download the edited project source ZIP from Overleaf. Flatten included
   TeX files into the main file first. Import the ZIP using the second
   command. Use `--title "New title"` to override the title from LaTeX.
4. Review `document.md` and `manifest.json` in the new archive. Keep the
   original MDZ and LaTeX sources for features outside the transfer.

The bridge transfers one main document, plain title and author names, and
referenced PNG, JPEG and PDF figures. Use archive-root-relative paths
containing ASCII letters, digits, periods, underscores, hyphens and slashes.
Remote images, custom styles, bibliography files, advanced macros,
interactive kernels, history and annotations are outside this workflow.
Pandoc converts formatting and may lose unsupported constructs. Only
compile trusted LaTeX in an isolated environment.

Run `python -m unittest integrations.overleaf.test_project` for the
offline round trip. It also compiles the generated test project when
`pdflatex` is on the path.
