import { expect, it, vi } from "vitest";
import { prepareMarkdown } from "./prepare-markdown.js";

const loaded = vi.hoisted(() => vi.fn());
vi.mock("./math.js", async (importOriginal) => {
  loaded();
  return importOriginal<typeof import("./math.js")>();
});

it("defers KaTeX until a math span appears after include resolution", async () => {
  expect(await prepareMarkdown("Tickets cost $5.", {})).toBe("Tickets cost $5.");
  expect(loaded).not.toHaveBeenCalled();
  const archiveEntries = new Map([["formula.md", new TextEncoder().encode("$x^2$")]]);
  const included = await prepareMarkdown("::include[target=formula.md]", { archiveEntries });
  expect(included).toContain("mdz-math-inline");
  expect(await prepareMarkdown("$$a\n+b$$", {})).toContain("mdz-math-display");
  expect(loaded).toHaveBeenCalledTimes(1);
});
