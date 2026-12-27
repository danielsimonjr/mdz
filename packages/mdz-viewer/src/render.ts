import { processMath } from "./math.js";
import { expandMarkdown, renderExpanded, type RenderOptions } from "./render-core.js";

export { toSanitizedHtml, type RenderOptions } from "./render-core.js";

/**
 * Render MDZ markdown to sanitized HTML.
 *
 * Pipeline:
 *   1. `processDirectives` — pre-marked transform that resolves
 *      `::ref` / `::cite` / `::fig` / `::eq` / `::tab` / `::bibliography`
 *      to HTML islands. See `directives.ts`.
 *   2. `processMath` — pre-marked transform that renders `$inline$`
 *      and `$$display$$` LaTeX via KaTeX (HTML output, no MathML).
 *      Runs AFTER directives so directive-emitted ARIA labels and
 *      hashes don't trip the math regex; runs BEFORE marked so the
 *      KaTeX HTML survives unchanged.
 *   3. `marked.parse` — CommonMark + GFM. HTML islands from steps 1
 *      and 2 pass through unchanged.
 *   4. `sanitizeHtml` — allowlist walk. KaTeX HTML output uses only
 *      `<span>` elements with class names (no `<math>` element since
 *      we use `output: "html"`); every tag is in `ALLOWED_TAGS`.
 */
export function renderMarkdown(md: string, opts: RenderOptions): string {
  return renderExpanded(processMath(expandMarkdown(md, opts)), opts);
}
