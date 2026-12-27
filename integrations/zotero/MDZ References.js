{
	"translatorID": "e6a68fb7-ae86-4ed0-b99f-9be0ef60a4ba",
	"label": "MDZ References",
	"creator": "MDZ contributors",
	"target": "json",
	"minVersion": "7.0",
	"maxVersion": "",
	"priority": 99,
	"configOptions": {
		"async": true
	},
	"inRepository": false,
	"translatorType": 3,
	"lastUpdated": "2026-12-27 03:15:00"
}

// MDZ uses CSL-JSON at the archive root. Its ::cite keys follow the
// narrower ident production in spec/grammar/mdz-directives.abnf.
const keyPattern = /^[A-Za-z][A-Za-z0-9_-]*$/;
const keyLine = /^citation key[ \t]*:[ \t]*(.*)$/im;

function validateReferences(rows) {
	if (!Array.isArray(rows)) throw new Error("Expected a references.json array");
	const seen = new Set();
	for (const row of rows) {
		if (!row || typeof row.type !== "string" || !row.type.trim()) {
			throw new Error("Each MDZ reference requires a CSL type");
		}
		if (typeof row.id !== "string" || !keyPattern.test(row.id)) {
			throw new Error("Invalid MDZ citation key: " + row.id);
		}
		if (seen.has(row.id)) throw new Error("Duplicate MDZ citation key: " + row.id);
		seen.add(row.id);
	}
}

function readReferences() {
	let input = "";
	let chunk;
	while ((chunk = Zotero.read(65536))) input += chunk;
	const rows = JSON.parse(input.replace(/^\uFEFF/, ""));
	validateReferences(rows);
	return rows;
}

function detectImport() {
	try {
		return readReferences().length > 0;
	}
	catch (error) {
		return false;
	}
}

async function doImport() {
	for (const row of readReferences()) {
		const item = new Zotero.Item();
		ZU.itemFromCSLJSON(item, row);
		// Preserve the key even when the local Zotero item ID changes.
		const extra = (item.extra || "").split(/\r?\n/).filter(line => !keyLine.test(line));
		extra.push("Citation Key: " + row.id);
		item.extra = extra.join("\n").trim();
		await item.complete();
	}
}

function doExport() {
	const rows = [];
	let item;
	while ((item = Zotero.nextItem())) {
		if (["attachment", "note", "annotation"].includes(item.itemType)) continue;
		const extra = (item.extra || "").match(keyLine);
		const libraryKey = item.key || (item.uri || "").split("/").pop();
		const id = item.citationKey || (extra && extra[1].trim())
			|| (libraryKey && "zotero-" + libraryKey);
		if (!id) throw new Error("Set a Citation Key in Extra for " + item.title);
		// Avoid serializing the key a second time as part of a CSL note.
		const source = Object.assign({}, item);
		if (extra) source.extra = item.extra.replace(keyLine, "").trim();
		const reference = ZU.itemToCSLJSON(source);
		reference.id = id;
		rows.push(reference);
	}
	validateReferences(rows);
	Zotero.write(JSON.stringify(rows, null, 2) + "\n");
}
