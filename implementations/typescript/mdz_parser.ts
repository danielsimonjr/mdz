/** Line-oriented MDZ reference parser. Like the Python implementation, delegate
 * attribute syntax to a grammar and keep fenced bodies opaque. */
import { createToken, EmbeddedActionsParser, Lexer } from "chevrotain";

export class ParseError extends Error {
  constructor(message: string, readonly line: number) {
    super(`Line ${line}: ${message}`);
    this.name = "ParseError";
  }
}

interface Attributes {
  classes: string[];
  id?: string;
  kv: Record<string, string>;
}

function empty(): Attributes {
  return { classes: [], kv: Object.create(null) };
}

const Space = createToken({ name: "Space", pattern: /\s+/, group: Lexer.SKIPPED });
const Class = createToken({ name: "Class", pattern: /\.[A-Za-z][\w-]*/ });
const Id = createToken({ name: "Id", pattern: /#[A-Za-z][\w-]*/ });
const Key = createToken({ name: "Key", pattern: /[A-Za-z][\w-]*/ });
const Equal = createToken({ name: "Equal", pattern: /=/, push_mode: "value" });
const Value = createToken({
  name: "Value",
  pattern: /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\w[\w.-]*/,
  pop_mode: true,
});

const modes = { items: [Space, Class, Id, Key, Equal], value: [Space, Value] };
const lexer = new Lexer({ modes, defaultMode: "items" });
const escapes: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };

function decode(value: string): string {
  if (!/^['"]/.test(value)) return value;
  return value.slice(1, -1).replace(/\\(.)/g, (_, ch) => escapes[ch] ?? ch);
}

class AttributeParser extends EmbeddedActionsParser {
  constructor() {
    super([...modes.items, Value]);
    this.performSelfAnalysis();
  }

  attributes = this.RULE("attributes", () => {
    const attrs = empty();
    this.MANY(() => this.OR([
      { ALT: () => {
        const cls = this.CONSUME(Class);
        this.ACTION(() => attrs.classes.push(cls.image.slice(1)));
      } },
      { ALT: () => {
        const id = this.CONSUME(Id);
        this.ACTION(() => { attrs.id ??= id.image.slice(1); });
      } },
      { ALT: () => {
        const key = this.CONSUME(Key);
        const value = this.OPTION(() => {
          this.CONSUME(Equal);
          return this.CONSUME(Value);
        });
        this.ACTION(() => { attrs.kv[key.image] = value ? decode(value.image) : "true"; });
      } },
    ]));
    return attrs;
  });
}

const parser = new AttributeParser();

function attributes(body: string | undefined, line: number, strict = true): Attributes {
  if (!body) return empty();
  const lexed = lexer.tokenize(body);
  parser.input = lexed.tokens;
  const attrs = parser.attributes();
  if (lexed.errors.length || parser.errors.length) {
    if (!strict) return empty();
    throw new ParseError("malformed directive attributes: " + body, line);
  }
  return attrs;
}

export interface Block {
  type: string;
  classes: string[];
  id?: string;
  [key: string]: unknown;
}

const fence = /^\s*```([\w-]*)\s*$/;
const output = /^\s*::output(?:\{([^}]*)\})?\s*$/;
const labeled = new Map([["fig", "figure"], ["eq", "equation"], ["tab", "table"]]);

/** Parse blocks with 1-based error locations and the Python reference AST shape. */
export function parse(text: string): Block[] {
  const lines = text.split(/\r\n?|\n/);
  const blocks: Block[] = [];
  const containers: string[][] = [];
  let pending = empty();
  let i = 0;

  function emit(type: string, data: Record<string, unknown>, inline = empty()) {
    const classes = new Set([...inline.classes, ...pending.classes, ...containers.flat()]);
    const align = [...classes].find(c => c.startsWith("align-"));
    const other = [...classes].filter(c => !c.startsWith("align-")).sort();
    const block: Block = { type, ...data, classes: align ? [align, ...other] : other };
    const id = inline.id || pending.id;
    if (id) block.id = id;
    blocks.push(block);
    pending = empty();
  }

  function skipBlank() {
    while (i < lines.length && !lines[i].trim()) i++;
  }

  function readFence() {
    const start = ++i;
    while (i < lines.length && lines[i].trim() !== "```") i++;
    if (i === lines.length) throw new ParseError("unterminated fenced code block", start);
    return lines.slice(start, i++).join("\n");
  }

  function cell(attrs: Attributes, line: number) {
    skipBlank();
    const match = fence.exec(lines[i]);
    if (!match) throw new ParseError("::cell requires a fenced source code block", line);
    const source = readFence();
    if (!source.trim()) throw new ParseError("::cell source block is empty", line);
    const outputs: Record<string, string>[] = [];
    skipBlank();
    while (i < lines.length) {
      const next = output.exec(lines[i]);
      if (!next) break;
      const at = ++i;
      const { type, mime, src } = attributes(next[1], at).kv;
      if (!type) throw new ParseError("::output requires an explicit type", at);
      skipBlank();
      const body = fence.test(lines[i]) ? readFence() : "";
      if (!body && !src) throw new ParseError("::output requires an inline fenced body or src", at);
      outputs.push({ type, ...(mime && { mime }), ...(src && { src }), ...(body && { body }) });
      skipBlank();
    }
    const { language = match[1], kernel = "", execution_count, frozen } = attrs.kv;
    const data: Record<string, unknown> = { language, kernel, source, outputs };
    if (execution_count !== undefined) {
      const count = Number(execution_count);
      if (!/^[+-]?\d+$/.test(execution_count) || !Number.isSafeInteger(count))
        throw new ParseError("::cell execution_count must be an integer", line);
      if (count < 0) throw new ParseError("::cell execution_count must be a non-negative integer", line);
      data.execution_count = count;
    }
    if (frozen === "true") data.frozen = true;
    emit("cell", data, attrs);
  }

  while (i < lines.length) {
    const raw = lines[i++];
    const line = raw.trim();
    if (!line) continue;
    if (/^:{3,}$/.test(line) && containers.length) {
      containers.pop();
      continue;
    }
    const container = /^:{3,}([a-z][a-z0-9-]*)?(?:\{([^}]*)\})?$/.exec(line);
    if (container && (container[1] || container[2] !== undefined)) {
      containers.push(attributes(container[2], i).classes);
      continue;
    }
    const shorthand = /^\{:\.([a-z][a-z0-9-]*)\}$/.exec(line);
    if (shorthand) {
      pending = { ...empty(), classes: ["align-" + shorthand[1]] };
      continue;
    }
    if (/^\{[^}]*[.#][^}]*\}$/.test(line)) {
      pending = attributes(line.slice(1, -1), i, false);
      continue;
    }
    const directive = /^::([a-z][a-z0-9-]*)(?:\[([^\]]*)\])?(?:\{([^}]*)\})?$/.exec(line);
    if (directive) {
      const [, name, label, body] = directive;
      const attrs = attributes(body, i);
      const kind = labeled.get(name);
      if (name === "cell" && label === undefined) {
        cell(attrs, i);
      } else if (name === "include") {
        const kv = { ...attributes(label, i).kv, ...attrs.kv };
        const { fragment, content_hash } = kv;
        const target = kv.target || kv.path;
        if (!target?.trim()) throw new ParseError("::include requires a non-empty `target`", i);
        emit("include", { target, ...(fragment && { fragment }), ...(content_hash && { content_hash }) }, attrs);
      } else if (kind && label === undefined && body !== undefined) {
        attrs.id = attrs.kv.id || attrs.id;
        if (!attrs.id?.trim()) throw new ParseError("::" + name + " requires a non-empty `id`", i);
        if (!/^[A-Za-z][\w-]*$/.test(attrs.id)) throw new ParseError("invalid identifier", i);
        skipBlank();
        emit(kind, { body_source: lines[i++]?.trim() ?? "" }, attrs);
      } else {
        const { src } = attrs.kv;
        emit("directive", { name, label: label ?? "", ...(src !== undefined && { src }) }, attrs);
      }
      continue;
    }
    const heading = /^\s*(#{1,6})\s+(.*?)\s*$/.exec(raw);
    const quote = /^\s*>\s?(.*)$/.exec(raw);
    const item = /^\s*(\d+\.|[-*+])\s+(.+)$/.exec(raw);
    if (heading) emit("heading", { level: heading[1].length, text: heading[2] });
    else if (quote) emit("blockquote", { text: quote[1] });
    else if (item) emit(item[1].endsWith(".") ? "ordered_item" : "unordered_item", { text: item[2] });
    else emit("paragraph", { text: line });
  }
  return blocks;
}
