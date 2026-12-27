import { HAS_MATH } from "./math-patterns.js";
import { expandMarkdown, type RenderOptions } from "./render-core.js";

/** Only fetch KaTeX when assembled content includes a math span. */
export async function prepareMarkdown(md: string, opts: Omit<RenderOptions, "resolveAsset">): Promise<string> {
  const expanded = expandMarkdown(md, opts);
  if (!HAS_MATH.test(expanded)) return expanded;
  const { processMath } = await import("./math.js");
  return processMath(expanded);
}
