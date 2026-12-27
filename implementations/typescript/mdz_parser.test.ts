import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse, ParseError } from "./mdz_parser.js";

for (const category of ["positive", "negative", "edge", "roundtrip"]) {
  describe(category, () => {
    const dir = new URL(`../../tests/conformance/${category}/`, import.meta.url);
    const read = (file: string) => readFileSync(new URL(file, dir), "utf8");
    for (const file of readdirSync(dir).filter(name => name.endsWith(".md"))) {
      it(file, () => {
        const base = file.slice(0, -3);
        const source = read(file);
        if (category === "negative") {
          const expected = JSON.parse(read(base + ".expected-error.json"));
          expect(() => parse(source)).toThrowError(ParseError);
          expect(() => parse(source)).toThrowError(expect.objectContaining({
            line: expected.line,
            message: expect.stringContaining(expected.error_contains),
          }));
        } else {
          expect(parse(source)).toEqual(JSON.parse(read(base + ".expected.json")));
        }
      });
    }
  });
}

it("preserves Unicode, quoted escapes, and unquoted attribute values", () => {
  expect(parse(String.raw`::audio{src="résumé\".mp3" controls #track .wide}`))
    .toEqual([{ type: "directive", name: "audio", src: 'résumé".mp3', label: "", id: "track", classes: ["wide"] }]);
  expect(parse("::include[path=foo.md]")[0].target).toBe("foo.md");
});

it("rejects malformed directive attributes without poisoning subsequent parses", () => {
  expect(() => parse('::cell{language="broken}')).toThrow(ParseError);
  expect(parse("{.center}\nOK")[0].classes).toEqual(["center"]);
});

it("keeps language-tagged fences inside cell source and output", () => {
  const body = "sample\n```python\nprint(1)";
  const source = "::cell\n```markdown\n" + body;
  const output = source + '\n```\n::output{type="text"}\n```\n' + body;
  expect(parse(output + "\n```")).toMatchObject([
    { source: body, outputs: [{ type: "text", body }] },
  ]);
  for (const unfinished of [source, output]) {
    expect(() => parse(unfinished)).toThrow(/unterminated fenced code block/);
  }
});
