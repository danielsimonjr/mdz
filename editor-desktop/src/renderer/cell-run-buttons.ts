/**
 * Per-cell Run buttons — Phase 2.3b.1.3.
 *
 * After every preview render the editor calls
 * `attachCellRunButtons(previewHost, opts)` to inject a "Run" button
 * next to each Python `::cell` block. Clicking it invokes the same
 * kernel the toolbar uses, runs the cell's source standalone, and
 * either prepends an `::output` block to the document or surfaces
 * the result in the title bar.
 *
 * Use only parsed cells whose source matches the sanitized preview.
 * Never run code supplied by an HTML attribute.
 *
 * UI: each Python cell gets a single button absolutely-positioned in
 * the cell's top-right corner. The button is added once per render;
 * `attachCellRunButtons` is idempotent — re-calling on the same DOM
 * doesn't duplicate buttons (it tags processed cells with
 * `data-mdz-run-attached`).
 */
import type { PythonKernel } from "./python-kernel.js";
import { extractPythonCells, runCells, insertOutputs, type PythonCell } from "./cell-runner.js";

const ATTACHED_FLAG = "mdzRunAttached";
const PROCESSED_CLASS = "mdz-run-button";

export interface CellRunButtonsOptions {
  markdown: string;
  isCurrent: () => boolean;
  /** Get the python kernel — async because it lazy-loads on first use. */
  getKernel: () => Promise<PythonKernel>;
  /**
   * Called after a single cell finishes running. The handler is
   * responsible for splicing the result back into the source (e.g.
   * the editor's `pane.setContent` flow).
   */
  onCellRun: (cell: PythonCell, runResult: import("./python-kernel.js").KernelResult) => void;
  /** Reports flow-level status to the title bar. */
  onStatus?: (text: string) => void;
}

/** Attach a single button to each matching cell, including repeated source. */
export function attachCellRunButtons(
  previewHost: HTMLElement,
  opts: CellRunButtonsOptions,
): void {
  const parsed = extractPythonCells(opts.markdown);
  const cells = previewHost.querySelectorAll<HTMLElement>(".mdz-cell.mdz-cell-lang-python");
  for (const [index, cell] of Array.from(cells).entries()) {
    if (cell.dataset[ATTACHED_FLAG] === "1") continue;
    const source = cell.querySelector(":scope > .mdz-cell-source > code")?.textContent;
    const candidate = parsed[index];
    if (!source || candidate?.source !== source || candidate.attributes.frozen === "true") continue;
    const button = makeRunButton(candidate, opts);
    // Position the button: ensure the cell is `position: relative`
    // so the button absolutely-positions inside it. We don't fight
    // existing CSS — set inline style only when not already set.
    if (!cell.style.position) cell.style.position = "relative";
    cell.appendChild(button);
    (cell.dataset as Record<string, string>)[ATTACHED_FLAG] = "1";
  }
}

function makeRunButton(
  cell: PythonCell,
  opts: CellRunButtonsOptions,
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = PROCESSED_CLASS;
  btn.textContent = "▶ Run";
  btn.title = "Run this Python cell";
  btn.setAttribute("aria-label", `Run cell ${cell.index + 1}`);
  btn.style.cssText = [
    "position:absolute",
    "top:0.4rem",
    "right:0.4rem",
    "padding:0.2rem 0.55rem",
    "border:1px solid #1d4ed8",
    "border-radius:3px",
    "background:white",
    "color:#1d4ed8",
    "cursor:pointer",
    "font-size:0.75rem",
    "font-family:inherit",
  ].join(";");
  btn.addEventListener("click", () => {
    if (opts.isCurrent()) void runOne(cell, btn, opts);
  });
  return btn;
}

async function runOne(
  cell: PythonCell,
  btn: HTMLButtonElement,
  opts: CellRunButtonsOptions,
): Promise<void> {
  const { index } = cell;
  const original = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Loading…";
  try {
    const kernel = await opts.getKernel();
    btn.textContent = "Running…";
    if (!opts.isCurrent()) return;
    const runs = await runCells([cell], kernel);
    if (!opts.isCurrent()) return;
    const result = runs[0]?.result;
    if (!result) {
      opts.onStatus?.(`Cell ${index + 1}: kernel returned no result`);
      return;
    }
    opts.onCellRun(cell, result);
    if (result.status === "ok") {
      opts.onStatus?.(`Cell ${index + 1}: ok`);
    } else if (result.status === "timeout") {
      opts.onStatus?.(`Cell ${index + 1}: timed out`);
    } else {
      opts.onStatus?.(`Cell ${index + 1}: ${result.errorMessage?.split("\n")[0] ?? "error"}`);
    }
  } catch (e) {
    opts.onStatus?.(`Cell ${index + 1} failed: ${(e as Error).message}`);
  } finally {
    btn.textContent = original;
    btn.disabled = false;
  }
}

/** Use the parsed offset to distinguish identical code in different cells. */
export function spliceSingleCellOutput(
  markdown: string,
  cellSource: string,
  result: import("./python-kernel.js").KernelResult,
  index = 0,
): string {
  const cell = extractPythonCells(markdown)[index];
  if (!cell || cell.source !== cellSource) return markdown;
  return insertOutputs(markdown, [{ cell, result }]);
}
