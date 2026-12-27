import { marked } from "marked";

// Marked omits link definitions from its token list. Find raw blocks in
// the normalized source so slicing preserves whitespace and definitions.
export function* markdownBlocks(source: string) {
  let offset = 0;
  for (const token of marked.lexer(source)) {
    const start = source.indexOf(token.raw, offset);
    if (start < 0) continue;
    offset = start + token.raw.length;
    yield { token, start, end: offset };
  }
}

/** Keep code and generated cell content opaque to subsequent text transforms. */
export function shieldCode(source: string, parseCells = false) {
  const data: string[] = [];
  let nonce = 0;
  while (source.includes("\uE000" + nonce + ":")) nonce++;
  const prefix = "\uE000" + nonce + ":";
  function mask(literal: string) {
    return prefix + (data.push(literal) - 1) + "\uE001";
  }
  let masked = "";
  let cursor = 0;
  const md = source.replace(/\r\n?/g, "\n");
  for (const { token, start, end } of markdownBlocks(md)) {
    if (token.type !== "code" && !(token.type === "html" && /class="mdz-(?:cell|output)/.test(token.raw))) continue;
    const before = md.slice(cursor, start);
    if (parseCells && /^::(?:cell|output)\{[^}\n]*\}[ \t]*$/.test(before.trimEnd().split("\n").pop() ?? "")) continue;
    const content = token.raw.trimEnd();
    masked += before + mask(content) + token.raw.slice(content.length);
    cursor = end;
  }
  masked += md.slice(cursor);
  // Inline code spans can also contain example directives.
  masked = masked.replace(/(`+)([^`\n]+)\1/g, mask);
  const pattern = new RegExp(prefix + "(\\d+)\uE001", "g");
  return { masked, mask, restore: (text: string) => text.replace(pattern, (_, index) => data[index]) };
}
