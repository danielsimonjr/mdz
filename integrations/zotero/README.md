# Zotero translator for MDZ references

Copy `MDZ References.js` into the `translators` folder in the Zotero 7
data directory, then restart Zotero. Use **Settings → Advanced → Files
and Folders → Show Data Directory** to locate it. Keep the filename and
the JSON header intact.

## Export

1. Select bibliographic items in Zotero, choose **Export Items**, and
   select **MDZ References**. Save as `references.json`.
2. Place that file at the MDZ archive root. Cite a record by its exact
   `id`, for example `::cite[smith2020]`. Check existing citations before
   replacing a bibliography.

Keys come from the item's citation key, a `Citation Key: smith2020` line
in Extra, or `zotero-` followed by the library item key. Each ID must be
unique, start with an ASCII letter, and contain only ASCII letters, digits,
hyphens or underscores. Correct invalid or duplicate keys in Zotero and
export again. Standalone notes and attachments are skipped.

## Import

Extract `references.json` from the archive and use **File → Import**.
The translator reads a CSL-JSON array and records each ID as a Citation
Key in Extra. Check the imported keys before re-exporting. Valid CSL-JSON
arrays with compatible IDs can also match this translator outside MDZ.
Zotero handles CSL field mapping, so unsupported fields may change.
Neither direction accesses a network service or edits the archive.

## Offline tests

Run `node integrations/zotero/translator.test.cjs` from the repository
root. Tests exercise the translator entry points using a simulated Zotero
runtime and the scientific-paper example. For a desktop smoke test,
import `examples/scientific-paper/source/references.json`, export both
items, and confirm the IDs remain `anthropic2026` and `smith2020`.
