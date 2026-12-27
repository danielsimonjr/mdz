# Prepare an arXiv source bundle

Run from the repository root with Python 3.12+ and Pandoc 3+.

```sh
python -m integrations.arxiv.submission paper.mdz source.tar.gz > review.json
tar -tzf source.tar.gz
```

The command writes a new gzip-compressed tar archive containing
`main.tex` and referenced figures. The separate JSON review file lists
the title, authors, abstract or description, license and included files.
It stays outside the submission archive. No account access or upload occurs.

The [Overleaf converter](../overleaf/README.md) defines supported Markdown,
LaTeX and image formats. Before submission, review each included file,
check all authors and permissions, and supply the publication abstract,
category and license in the submission interface. Resolve citations and
add any required bibliography material. Compile the reviewed source in
a clean, isolated TeX environment and compare the PDF with the original
paper. Verify the current [arXiv TeX requirements](https://info.arxiv.org/help/submit_tex.html)
and inspect the arXiv preview before submitting. A successful local build
does not establish arXiv acceptance.

Run `python -m unittest integrations.arxiv.test_submission` to check the
archive contents, metadata and overwrite protection offline.
