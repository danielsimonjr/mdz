# MDZ extension icons

The toolbar, extension manager and store listing use the 16, 48 and 128
pixel PNGs respectively. The [shared vector](../../tools/icons/mdz.svg)
has no external fonts or other runtime dependencies.

After installing the workspace with the optional Sharp package, run
`node tools/icons/build.mjs` from the repository root to regenerate
the extension and editor icons. The ZIP build uses the checked-in PNGs.
