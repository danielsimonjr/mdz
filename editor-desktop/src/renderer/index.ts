/**
 * Renderer entry point — wires the DOM to the editor-pane factory.
 *
 * Phase 2.3a.2 scope: open an MDZ → CodeMirror source pane on the
 * left, live `<mdz-viewer>`-style preview on the right, mode toggle
 * for source-only / preview-only / split. Save (Cmd/Ctrl+S) writes
 * to disk via the IPC bridge.
 *
 * 2.3a.3 (asset sidebar) and 2.3a.5 (picker pack) hang off the DOM
 * declared in `index.html`; this entry-point owns the pane lifecycle
 * and the open/save flows.
 */

import type { EditorApi } from "../preload/types.js";
import { createEditorPane, type EditorPane, type ViewMode } from "./editor-pane.js";
import { AssetStore, formatSize, webCryptoHasher } from "./asset-store.js";
import {
  openCellPicker,
  openIncludePicker,
  openFigPicker,
  openCitePicker,
  openAssetPointerPicker,
} from "./directive-modal.js";
import type { AssetPointerKind } from "./directive-insert.js";
import { collectExistingIds, collectBibliographyKeys } from "./directive-pickers.js";
import { checkMarkdown, summarize, type A11yViolation } from "./accessibility-checker.js";
import { runVariantFlow, summarizeFlow, type VariantEncoderCallback } from "./variant-flow.js";
import { extractPythonCells, runCells, insertOutputs } from "./cell-runner.js";
import { loadPyodideKernel, type PythonKernel } from "./python-kernel.js";
import { mergeKernelDeclaration } from "./kernel-manifest.js";
import { attachCellRunButtons, spliceSingleCellOutput } from "./cell-run-buttons.js";
import { tokenizeBlocks, diffBlocks } from "./block-diff.js";
import { renderBlockOps, renderDiffStats } from "./diff-render.js";
import {
  parseSnapshotIndex,
  reconstructVersionSync,
  type SnapshotIndex,
} from "@mdz-format/viewer";
import {
  loadAnnotations,
  buildThreads,
  findTrustWarnings,
  filterAnnotationsForRole,
  createAnnotation,
  selectionTarget,
  type Annotation,
  type ViewerRole,
} from "./annotations.js";
import { renderAnnotationSidebar, summarizeAnnotations } from "./annotations-render.js";
import { enumerateLocales, planAddLocale } from "./locales.js";
import { buildSyncScrollState, mapWithFallback, resolveLineHeightPx } from "./sync-scroll.js";

declare global {
  interface Window {
    editorApi: EditorApi;
  }
}

interface OpenSession {
  path: string;
  manifest: Record<string, unknown>;
  /** Main-process profile decision. Editing the preview cannot enable a kernel. */
  allowCellExecution: boolean;
  /** Original file content — used to detect "modified" state. */
  baseline: string;
}

const titleEl = document.getElementById("title")!;
const pathEl = document.getElementById("path")!;
const sourceHost = document.getElementById("source")!;
const previewHost = document.getElementById("preview")!;
const paneEl = document.getElementById("pane")!;
const openBtn = document.getElementById("open-btn") as HTMLButtonElement;
const saveBtn = document.getElementById("save-btn") as HTMLButtonElement;
const modifiedIndicator = document.getElementById("modified-indicator")!;
const modeButtons: Record<ViewMode, HTMLButtonElement> = {
  source: document.getElementById("mode-source") as HTMLButtonElement,
  split: document.getElementById("mode-split") as HTMLButtonElement,
  preview: document.getElementById("mode-preview") as HTMLButtonElement,
};

let session: OpenSession | null = null;
let pane: EditorPane | null = null;
let paneLoading: Promise<EditorPane> | undefined;
const assetStore = new AssetStore(webCryptoHasher);

const pickerButtons = {
  cell: document.getElementById("picker-cell") as HTMLButtonElement,
  include: document.getElementById("picker-include") as HTMLButtonElement,
  fig: document.getElementById("picker-fig") as HTMLButtonElement,
  cite: document.getElementById("picker-cite") as HTMLButtonElement,
  video: document.getElementById("picker-video") as HTMLButtonElement,
  audio: document.getElementById("picker-audio") as HTMLButtonElement,
  model: document.getElementById("picker-model") as HTMLButtonElement,
  embed: document.getElementById("picker-embed") as HTMLButtonElement,
  data: document.getElementById("picker-data") as HTMLButtonElement,
};

const a11yStatusEl = document.getElementById("a11y-status")!;
const a11yPanelEl = document.getElementById("a11y-panel")!;
const generateVariantsBtn = document.getElementById("generate-variants-btn") as HTMLButtonElement;
const runCellsBtn = document.getElementById("run-cells-btn") as HTMLButtonElement;
const diffBtn = document.getElementById("diff-btn") as HTMLButtonElement;
const localeBtn = document.getElementById("locale-btn") as HTMLButtonElement;

/**
 * Track the open archive's parsed snapshot index + raw entry text
 * so the Compare-versions modal can reconstruct any saved version
 * without going back through the file system.
 */
let snapshotIndex: SnapshotIndex | null = null;
const snapshotEntryText = new Map<string, string>();

let annotations: Annotation[] = [];
const annotationListEl = document.getElementById("annotation-list")!;
const annotationCountEl = document.getElementById("annotation-count")!;
const tabAssets = document.getElementById("tab-assets") as HTMLButtonElement;
const tabAnnotations = document.getElementById("tab-annotations") as HTMLButtonElement;
const panelAssets = document.getElementById("panel-assets")!;
const panelAnnotations = document.getElementById("panel-annotations")!;

function activateSidebarTab(which: "assets" | "annotations"): void {
  tabAssets.setAttribute("aria-selected", String(which === "assets"));
  tabAnnotations.setAttribute("aria-selected", String(which === "annotations"));
  panelAssets.dataset.active = String(which === "assets");
  panelAnnotations.dataset.active = String(which === "annotations");
}
tabAssets.addEventListener("click", () => activateSidebarTab("assets"));
tabAnnotations.addEventListener("click", () => activateSidebarTab("annotations"));

/**
 * Viewer role from `--role=public|editor`. Resolved on first
 * archive load and held for the session; the editor doesn't
 * support hot-swapping mid-session.
 */
const decisionButton = document.querySelector<HTMLButtonElement>("#new-decision")!;
let viewerRole: ViewerRole = "public";
window.editorApi.getRole().then((r) => {
  viewerRole = r;
  decisionButton.hidden = r !== "editor";
  refreshAnnotationsPanel();
}).catch(() => undefined);

function refreshAnnotationsPanel(): void {
  // Apply --role filter before rendering. Public viewers don't see
  // confidential editor comments or in-progress
  // request-changes (per spec/directives/peer-review-annotations.md).
  const visible = filterAnnotationsForRole(annotations, viewerRole);
  if (visible.length === 0) {
    annotationListEl.innerHTML = `<p class="annotation-empty">No annotations.</p>`;
    annotationCountEl.textContent = "0";
    return;
  }
  // Embedded public keys establish no editorial identity. Keep warnings until
  // independent trusted-key verification is available in the sidebar.
  const verified = false;
  const warnings = findTrustWarnings(visible, new Set());
  const threads = buildThreads(visible);
  annotationListEl.innerHTML = renderAnnotationSidebar(threads, warnings, verified);
  annotationCountEl.textContent = String(threads.length);
  // Update the title-bar mini-summary too, so users see whether
  // annotations are present without opening the panel.
  const summary = summarizeAnnotations(threads);
  if (summary !== "0 annotations" && tabAnnotations.getAttribute("aria-selected") !== "true") {
    tabAnnotations.title = summary;
  }
}

const commentButton = document.querySelector<HTMLButtonElement>("#new-comment")!;
commentButton.addEventListener("click", () => void composeAnnotation({ kind: "comment" }));
decisionButton.addEventListener("click", () => void composeAnnotation({ kind: "decision" }));
annotationListEl.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;
  if (!target.matches("button[data-annotation-action='reply']")) return;
  const parentId = target.closest<HTMLElement>("[data-annotation-id]")?.dataset.annotationId;
  if (parentId) void composeAnnotation({ kind: "reply", parentId });
});

function needsConversion(doc: OpenSession): boolean {
  return /\.mdx$/i.test(doc.path) || "mdx_version" in doc.manifest;
}

type AnnotationAction = { kind: "comment" } | { kind: "reply"; parentId: string } | { kind: "decision" };

async function composeAnnotation(action: AnnotationAction) {
  const decision = action.kind === "decision";
  if (!session || !pane || (decision && viewerRole !== "editor")) return;
  if (!modifiedIndicator.hidden) {
    window.alert("Save the current version before annotating.");
    return;
  }
  const original = session;
  if (needsConversion(session)) {
    await saveFlow();
    if (session !== original || needsConversion(session)) return;
  }
  const source = (session.manifest.content as { entry_point?: string })?.entry_point ?? "document.md";
  const { from, to } = pane.getSelection();
  const selection = action.kind === "comment" ? selectionTarget(source, pane.getContent(), from, to) : null;
  if (action.kind === "comment" && !selection) return;

  const dialog = document.querySelector<HTMLDialogElement>("#reply-dialog")!;
  const form = dialog.querySelector("form")!;
  form.reset();
  const message = dialog.querySelector<HTMLTextAreaElement>("[name=reply]")!;
  message.setCustomValidity("");
  message.oninput = () => message.setCustomValidity(message.value.trim() ? "" : "Enter a message.");
  const quote = dialog.querySelector<HTMLElement>("#comment-quote")!;
  quote.hidden = !selection;
  quote.textContent = selection?.selector?.exact ?? "";
  dialog.querySelector<HTMLElement>("#reply-heading")!.textContent = decision
    ? "Record editorial decision" : selection ? "Comment on selection" : "Reply to annotation";
  dialog.querySelector<HTMLElement>("#decision-control")!.hidden = !decision;
  dialog.querySelector<HTMLElement>("#decision-scope")!.hidden = !decision;
  const sign = dialog.querySelector<HTMLInputElement>("[name=sign]")!;
  sign.checked = decision;
  sign.disabled = decision;
  dialog.querySelector<HTMLButtonElement>("[value=save]")!.textContent = decision
    ? "Sign and save decision" : selection ? "Save comment" : "Save reply";
  dialog.returnValue = "";
  dialog.showModal();
  await new Promise<void>((done) => dialog.addEventListener("close", () => done(), { once: true }));
  if (dialog.returnValue !== "save" || session !== original || !modifiedIndicator.hidden) return;
  const body = message.value.trim();
  if (!body) return;
  const motivation = new FormData(form).get("decision");
  if (motivation !== "review-accept" && motivation !== "review-reject" && motivation !== "review-request-changes") return;
  const { annotation, path } = createAnnotation({
    role: decision ? "editor" : viewerRole === "public" ? "reader" : "reviewer",
    motivation: decision ? motivation : selection ? "commenting" : "replying",
    target: action.kind === "reply" ? action.parentId : selection ?? { source },
    body: { type: "TextualBody", value: body, format: "text/plain" },
  });
  const result = await window.editorApi.saveAnnotation(
    session.path,
    path,
    JSON.stringify(annotation, null, 2),
    sign.checked,
  );
  if (!result.ok) {
    window.alert(`Failed to save annotation: ${result.error}`);
    return;
  }
  // Persist locally so the panel reflects immediately without a full
  // archive re-open. The next save/open will re-load from disk.
  if (session !== original) return;
  annotations = [...annotations, JSON.parse(result.annotationJson) as Annotation];
  refreshAnnotationsPanel();
}

function loadAnnotationsState(entries: ReadonlyMap<string, Uint8Array>): void {
  const result = loadAnnotations(entries);
  annotations = result.annotations;
  if (result.errors.length > 0) {
    console.warn("[annotations] parse errors:", result.errors);
  }
  refreshAnnotationsPanel();
}

const dropzone = document.getElementById("asset-dropzone") as HTMLDivElement;
const assetListEl = document.getElementById("asset-list") as HTMLUListElement;
const assetCountEl = document.getElementById("asset-count")!;
const fileInput = document.getElementById("asset-file-input") as HTMLInputElement;

function renderAssetList(): void {
  assetListEl.innerHTML = "";
  const entries = assetStore.list();
  assetCountEl.textContent = String(entries.length);
  for (const e of entries) {
    const li = document.createElement("li");
    const span = document.createElement("span");
    span.className = "asset-path";
    span.textContent = e.path;
    span.title = `${e.path}\n${e.contentHash}`;
    const size = document.createElement("span");
    size.className = "asset-size";
    size.textContent = formatSize(e.sizeBytes);
    const del = document.createElement("button");
    del.className = "asset-delete";
    del.type = "button";
    del.textContent = "×";
    del.title = `Remove ${e.path}`;
    del.addEventListener("click", () => {
      assetStore.remove(e.path);
      renderAssetList();
      if (session) setModified(true);
    });
    li.append(span, size, del);
    assetListEl.append(li);
  }
}

async function ingestFiles(files: FileList | File[]): Promise<void> {
  for (const f of Array.from(files)) {
    const buf = new Uint8Array(await f.arrayBuffer());
    await assetStore.add(f.name, buf);
  }
  renderAssetList();
  if (session) setModified(true);
}

dropzone.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  if (fileInput.files) {
    void ingestFiles(fileInput.files);
    fileInput.value = "";
  }
});
dropzone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropzone.classList.add("dragover");
});
dropzone.addEventListener("dragleave", () => {
  dropzone.classList.remove("dragover");
});
dropzone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropzone.classList.remove("dragover");
  if (e.dataTransfer?.files.length) {
    void ingestFiles(e.dataTransfer.files);
  }
});

function setModified(modified: boolean): void {
  modifiedIndicator.hidden = !modified;
}

function setModeButtons(active: ViewMode): void {
  for (const [m, btn] of Object.entries(modeButtons)) {
    btn.setAttribute("aria-pressed", String(m === active));
  }
}

function setPickersEnabled(enabled: boolean): void {
  for (const btn of Object.values(pickerButtons)) btn.disabled = !enabled;
  generateVariantsBtn.disabled = !enabled;
  runCellsBtn.disabled = !enabled || !session?.allowCellExecution;
  diffBtn.disabled = !enabled;
  localeBtn.disabled = !enabled;
}

/**
 * Track raw locale-file text per archive open so the
 * "Compare locales" modal can pull a sibling without going back
 * through IPC.
 */
const localeFileText = new Map<string, string>();
const editedLocaleFiles = new Set<string>();

function loadLocaleState(entries: ReadonlyMap<string, Uint8Array>): void {
  localeFileText.clear();
  editedLocaleFiles.clear();
  if (!session) return;
  for (const entry of enumerateLocales(session.manifest)) {
    const bytes = entries.get(entry.path);
    if (bytes) localeFileText.set(entry.path, new TextDecoder().decode(bytes));
  }
}

function openLocaleModal(): void {
  if (!pane || !session) return;
  const localeEntries = enumerateLocales(session.manifest);
  // The source pane edits content.entry_point. A bundle's default locale
  // may identify another file, and several tags may share the same file.
  const mainPath = (session.manifest.content as { entry_point?: string })?.entry_point ?? "document.md";
  const primary = localeEntries.find(e => e.path === mainPath);
  const hasSiblings = localeEntries.some(e => e.path !== mainPath);
  const dialog = document.createElement("dialog");
  dialog.className = "locale-modal";
  dialog.innerHTML = `
    <div class="locale-modal-header">
      <h3 style="margin:0;font-size:1rem;">Compare &amp; edit locales</h3>
      <div class="diff-modal-controls">
        <select aria-label="Sibling locale"></select>
        <button type="button" class="add-locale-btn" title="Add a new sibling locale">+ Add locale</button>
        <button type="button" class="save-locale-btn" title="Save right-pane edits to the archive's locale file">Save locale</button>
        <button type="button" class="cancel-btn">Close</button>
      </div>
    </div>
    <div class="locale-modal-body">
      <div class="locale-pane left-pane"></div>
      <textarea class="locale-pane right-pane" spellcheck="false" aria-label="Sibling locale source"></textarea>
    </div>
  `;
  const select = dialog.querySelector("select") as HTMLSelectElement;
  const populateSelect = (): void => {
    select.innerHTML = "";
    for (const e of localeEntries) {
      if (e.path === mainPath) continue;
      const opt = document.createElement("option");
      opt.value = e.language;
      opt.textContent = e.language;
      select.appendChild(opt);
    }
  };
  populateSelect();
  const leftPane = dialog.querySelector(".left-pane") as HTMLDivElement;
  const rightPane = dialog.querySelector(".right-pane") as HTMLTextAreaElement;
  const cancelBtn = dialog.querySelector(".cancel-btn") as HTMLButtonElement;
  const addLocaleBtn = dialog.querySelector(".add-locale-btn") as HTMLButtonElement;
  const saveLocaleBtn = dialog.querySelector(".save-locale-btn") as HTMLButtonElement;
  if (!hasSiblings) {
    rightPane.value = "";
    rightPane.placeholder = "(no sibling locale yet — click \"+ Add locale\" to create one)";
  }

  let syncing = false;
  const refresh = (): void => {
    const leftText = pane!.getContent();
    const sibling = localeEntries.find(e => e.language === select.value);
    const rightText = sibling ? localeFileText.get(sibling.path) ?? "" : "";
    leftPane.innerHTML = `<h4>${escapeHtmlSimple(primary?.language ?? mainPath)} (current draft)</h4>` + escapeHtmlSimple(leftText);
    rightPane.value = rightText;
    saveLocaleBtn.disabled = !select.value;
    const state = buildSyncScrollState(leftText, rightText);
    leftPane.scrollTop = 0;
    rightPane.scrollTop = 0;
    // Each pane may have its own font-size + line-height (the right
    // pane is a <textarea> with system-default sizing; the left
    // pane uses the editor's monospace stack). Read each
    // independently so user font-size preferences are respected.
    const leftLh = resolveLineHeightPx(leftPane);
    const rightLh = resolveLineHeightPx(rightPane);
    const scrollHandler = (source: "left" | "right"): (() => void) => () => {
      if (syncing) { syncing = false; return; }
      syncing = true;
      const fromPane = source === "left" ? leftPane : rightPane;
      const toPane = source === "left" ? rightPane : leftPane;
      const fromLh = source === "left" ? leftLh : rightLh;
      const toLh = source === "left" ? rightLh : leftLh;
      const sourceLine = Math.max(1, Math.round(fromPane.scrollTop / fromLh) + 1);
      const targetLine = mapWithFallback(state, sourceLine, source === "left" ? "ltr" : "rtl");
      toPane.scrollTop = (targetLine - 1) * toLh;
    };
    leftPane.addEventListener("scroll", scrollHandler("left"));
    rightPane.addEventListener("scroll", scrollHandler("right"));
  };

  select.addEventListener("change", refresh);
  cancelBtn.addEventListener("click", () => { dialog.close(); dialog.remove(); });

  saveLocaleBtn.addEventListener("click", () => {
    if (!session || !select.value) return;
    // Update the in-memory locale text. saveFlow picks it up from the
    // assetStore's writeback path on the next save.
    const sibling = localeEntries.find(e => e.language === select.value);
    if (!sibling || sibling.path === mainPath) return;
    localeFileText.set(sibling.path, rightPane.value);
    editedLocaleFiles.add(sibling.path);
    setModified(true);
    titleEl.textContent = `Locale ${select.value} edited (save the document to persist).`;
  });

  addLocaleBtn.addEventListener("click", () => {
    if (!session) return;
    const tag = window.prompt("New locale BCP-47 tag (e.g. es-ES):", "");
    if (!tag) return;
    if (localeEntries.some((e) => e.language === tag)) {
      titleEl.textContent = `Locale ${tag} already declared.`;
      return;
    }
    try {
      const { manifest: patched, newPath } = planAddLocale(session.manifest, tag);
      session.manifest = patched;
      // Seed the new locale's file text with the primary draft so the
      // user can edit it down — same as the spec's "pre-populated
      // from the current pane" rule.
      const primaryText = pane!.getContent();
      localeFileText.set(newPath, primaryText);
      editedLocaleFiles.add(newPath);
      // Update enumeration so the dropdown picks it up.
      localeEntries.push({ language: tag, path: newPath, primary: false });
      populateSelect();
      select.value = tag;
      setModified(true);
      titleEl.textContent = `Added locale ${tag} → ${newPath} (save to persist).`;
      refresh();
    } catch (e) {
      titleEl.textContent = `Add-locale failed: ${(e as Error).message}`;
    }
  });

  document.body.appendChild(dialog);
  dialog.showModal();
  refresh();
}

// `escapeHtmlSimple` retired in Phase 4.6.9 in favour of the
// canonical `escapeHtml` from `./html-escape.ts`. Re-exported as
// the same name to keep the two existing call sites unchanged.
import { escapeHtml as escapeHtmlSimple } from "./html-escape.js";

localeBtn.addEventListener("click", openLocaleModal);

/**
 * Load `history/snapshots/index.json` + every snapshot file from
 * the archive's entry map into module state. Called on every open.
 * No-ops gracefully if the extension isn't declared.
 */
function loadSnapshotState(entries: ReadonlyMap<string, Uint8Array>): void {
  snapshotIndex = null;
  snapshotEntryText.clear();
  const indexBytes = entries.get("history/snapshots/index.json");
  if (!indexBytes) return;
  try {
    snapshotIndex = parseSnapshotIndex(new TextDecoder().decode(indexBytes));
  } catch {
    // Malformed index — leave snapshotIndex null. The diff button
    // surfaces the parse error when clicked.
    return;
  }
  for (const [path, bytes] of entries) {
    if (path.startsWith("history/snapshots/base/") || path.startsWith("history/snapshots/deltas/")) {
      snapshotEntryText.set(path, new TextDecoder().decode(bytes));
    }
  }
}

function listSnapshotVersions(): string[] {
  if (!snapshotIndex) return [];
  const out: string[] = [];
  for (const chain of snapshotIndex.chains) {
    out.push(chain.base_version);
    for (const d of chain.deltas) out.push(d.version);
  }
  return out;
}

function openDiffModal(): void {
  if (!pane) return;
  const versions = listSnapshotVersions();
  if (versions.length === 0) {
    titleEl.textContent = "No saved snapshots — use `mdz snapshot create` to seed history.";
    return;
  }
  const dialog = document.createElement("dialog");
  dialog.className = "diff-modal";
  dialog.innerHTML = `
    <div class="diff-modal-header">
      <h3>Compare current draft vs.</h3>
      <div class="diff-modal-controls">
        <select aria-label="Snapshot version"></select>
        <button type="button" class="cancel-btn">Close</button>
      </div>
    </div>
    <div class="diff-modal-body"></div>
  `;
  const select = dialog.querySelector("select") as HTMLSelectElement;
  for (const v of versions) {
    const opt = document.createElement("option");
    opt.value = v;
    opt.textContent = v;
    select.appendChild(opt);
  }
  const body = dialog.querySelector(".diff-modal-body") as HTMLDivElement;
  const cancelBtn = dialog.querySelector(".cancel-btn") as HTMLButtonElement;
  const refresh = (): void => {
    if (!pane || !snapshotIndex) return;
    try {
      const oldText = reconstructVersionSync(snapshotIndex, select.value, snapshotEntryText);
      const newText = pane.getContent();
      const ops = diffBlocks(tokenizeBlocks(oldText), tokenizeBlocks(newText));
      body.innerHTML = renderDiffStats(ops) + renderBlockOps(ops);
    } catch (e) {
      body.innerHTML = `<p class="empty">Reconstruction failed: ${(e as Error).message}</p>`;
    }
  };
  select.addEventListener("change", refresh);
  cancelBtn.addEventListener("click", () => {
    dialog.close();
    dialog.remove();
  });
  document.body.appendChild(dialog);
  dialog.showModal();
  refresh();
}

diffBtn.addEventListener("click", openDiffModal);

/**
 * Pyodide kernel handle. Lazy: we only download the ~10 MB WASM
 * bundle when the user first clicks "Run Python cells". Subsequent
 * clicks reuse the same handle (Pyodide globals persist between
 * runs — module-level imports stay loaded).
 */
let pythonKernel: PythonKernel | null = null;
async function getPythonKernel(): Promise<PythonKernel> {
  if (!session?.allowCellExecution) throw new Error("This preview cannot execute cells.");
  if (pythonKernel) return pythonKernel;
  pythonKernel = await loadPyodideKernel();
  return pythonKernel;
}

runCellsBtn.addEventListener("click", () => {
  void (async () => {
    if (!pane || !session?.allowCellExecution) return;
    const original = runCellsBtn.textContent;
    runCellsBtn.disabled = true;
    runCellsBtn.textContent = "Loading Python…";
    try {
      const originalSession = session;
      const source = pane.getContent();
      const cells = extractPythonCells(source).filter(cell => cell.attributes.frozen !== "true");
      if (cells.length === 0) {
        titleEl.textContent = "No Python cells in document.";
        return;
      }
      const kernel = await getPythonKernel();
      if (session !== originalSession || pane.getContent() !== source) return;
      runCellsBtn.textContent = `Running ${cells.length} cell${cells.length === 1 ? "" : "s"}…`;
      const runs = await runCells(cells, kernel);
      if (session !== originalSession || pane.getContent() !== source) return;
      const updated = insertOutputs(source, runs);
      if (session) {
        session.manifest = {
          ...session.manifest,
          interactivity: mergeKernelDeclaration(session.manifest,
            runs.map(run => run.cell.attributes.kernel || "pyodide")),
        };
      }
      pane.setContent(updated);
      const errored = runs.find((r) => r.result.status === "error");
      const timed = runs.find((r) => r.result.status === "timeout");
      if (errored) {
        titleEl.textContent = `Stopped at cell ${errored.cell.index + 1}: ${errored.result.errorMessage?.split("\n")[0] ?? "error"}`;
      } else if (timed) {
        titleEl.textContent = `Cell ${timed.cell.index + 1} timed out — interpreter may still be running`;
      } else {
        titleEl.textContent = `Ran ${runs.length} cell${runs.length === 1 ? "" : "s"}.`;
      }
      if (session) setModified(true);
    } catch (e) {
      titleEl.textContent = `Run-cells error: ${(e as Error).message}`;
    } finally {
      runCellsBtn.textContent = original;
      runCellsBtn.disabled = !session?.allowCellExecution;
    }
  })();
});

const ipcEncoder: VariantEncoderCallback = (input) =>
  window.editorApi.encodeVariants({ sources: input.sources, plan: input.plan });

generateVariantsBtn.addEventListener("click", () => {
  void (async () => {
    if (!session) return;
    generateVariantsBtn.disabled = true;
    const original = generateVariantsBtn.textContent;
    generateVariantsBtn.textContent = "Generating…";
    try {
      const result = await runVariantFlow(assetStore, ipcEncoder);
      titleEl.textContent = summarizeFlow(result);
      if (result.written > 0) {
        renderAssetList();
        setModified(true);
      }
    } catch (e) {
      titleEl.textContent = `Variant generation error: ${(e as Error).message}`;
    } finally {
      generateVariantsBtn.textContent = original;
      generateVariantsBtn.disabled = !session;
    }
  })();
});

/**
 * Run the accessibility checker over the current source + manifest
 * and update the status bar. Wired to the editor pane's onChange so
 * findings track keystrokes; the underlying check is regex-based and
 * fast enough that no extra debounce is needed (the source-render
 * debounce coalesces it for free).
 */
function refreshA11y(source: string): void {
  const violations = checkMarkdown(source, session?.manifest ?? null);
  a11yStatusEl.textContent = summarize(violations);
  a11yStatusEl.classList.toggle("has-issues", violations.length > 0);
  a11yStatusEl.classList.toggle("ok", violations.length === 0);
  renderA11yPanel(violations);
}

function renderA11yPanel(violations: ReadonlyArray<A11yViolation>): void {
  a11yPanelEl.innerHTML = "";
  if (violations.length === 0) {
    a11yPanelEl.hidden = true;
    return;
  }
  const ul = document.createElement("ul");
  for (const v of violations) {
    const li = document.createElement("li");
    const where = v.line > 0 ? `line ${v.line}` : "document";
    li.textContent = `[${v.rule} / WCAG ${v.wcag}] ${where}: ${v.message}`;
    ul.appendChild(li);
  }
  a11yPanelEl.appendChild(ul);
}

a11yStatusEl.addEventListener("click", () => {
  if (a11yPanelEl.children.length === 0) return;
  a11yPanelEl.hidden = !a11yPanelEl.hidden;
});
a11yStatusEl.addEventListener("keydown", (e) => {
  if ((e as KeyboardEvent).key === "Enter" || (e as KeyboardEvent).key === " ") {
    e.preventDefault();
    a11yStatusEl.click();
  }
});

/**
 * Bibliography lookup. CSL-JSON is read from the archive's
 * `references.json` (root-level by convention) when the archive is
 * opened — `referencesJson` below holds the raw text. When absent
 * or malformed the cite picker falls back to permissive mode (any
 * key accepted, no validation).
 */
let referencesJson: string | null = null;
function bibliographyKeysFromAssets(): ReadonlySet<string> | null {
  return referencesJson == null ? null : collectBibliographyKeys(referencesJson);
}

async function runPicker(
  open: () => Promise<import("./directive-insert.js").InsertionPayload | null>,
): Promise<void> {
  if (!pane) return;
  const payload = await open();
  if (!payload) return;
  pane.insertDirective(payload);
  if (session) setModified(true);
}

pickerButtons.cell.addEventListener("click", () => {
  void runPicker(() => openCellPicker(document.body));
});
pickerButtons.include.addEventListener("click", () => {
  void runPicker(() =>
    openIncludePicker(document.body, assetStore.list().map((e) => e.path)),
  );
});
pickerButtons.fig.addEventListener("click", () => {
  void runPicker(() =>
    openFigPicker(document.body, collectExistingIds(pane?.getContent() ?? "")),
  );
});
pickerButtons.cite.addEventListener("click", () => {
  void runPicker(() => openCitePicker(document.body, bibliographyKeysFromAssets()));
});

for (const kind of ["video", "audio", "model", "embed", "data"] as const satisfies ReadonlyArray<AssetPointerKind>) {
  pickerButtons[kind].addEventListener("click", () => {
    void runPicker(() =>
      openAssetPointerPicker(document.body, kind, assetStore.list().map((e) => e.path)),
    );
  });
}

function createPane(initialContent: string): Promise<EditorPane> {
  // Replace the placeholder paragraph with an empty preview host so
  // renderMarkdown's output isn't wrapped in the empty state.
  previewHost.innerHTML = "";
  return createEditorPane(
    { sourceHost, previewHost, modeHost: paneEl },
    {
      initialContent,
      mode: "split",
      onSelectionChange: (selected) => { commentButton.disabled = !selected; },
      onChange: (source) => {
        if (session) setModified(source !== session.baseline);
        refreshA11y(source);
      },
      onSave: () => {
        void saveFlow();
      },
      resolveMedia: async (path) => {
        const asset = await assetStore.materialize(path);
        return asset ? URL.createObjectURL(new Blob([asset.bytes as BlobPart], { type: asset.mimeType })) : null;
      },
      onPreviewRendered: (host, markdown) => {
        const original = session;
        if (!original?.allowCellExecution) return;
        // Phase 2.3b.1.3: inject Run buttons next to each Python
        // cell. Idempotent — re-renders on debounced source updates
        // don't duplicate buttons.
        attachCellRunButtons(host, {
          markdown,
          isCurrent: () => session === original && pane?.getContent() === markdown,
          getKernel: () => getPythonKernel(),
          onCellRun: (cell, result) => {
            if (!pane) return;
            const updated = spliceSingleCellOutput(markdown, cell.source, result, cell.index);
            if (updated !== pane.getContent()) {
              pane.setContent(updated);
              if (session) setModified(true);
            }
          },
          onStatus: (text) => {
            titleEl.textContent = text;
          },
        });
      },
    },
  );
}

async function openFlow(): Promise<void> {
  const path = await window.editorApi.pickOpen();
  if (!path) return;
  const result = await window.editorApi.openFromPath(path);
  if (!result.ok) {
    titleEl.textContent = `Error opening: ${result.error}`;
    titleEl.classList.add("empty");
    pathEl.textContent = "";
    return;
  }
  await showArchive(result.archive);
}

type EditorArchive = Extract<Awaited<ReturnType<EditorApi["openFromPath"]>>, { ok: true }>["archive"];

async function showArchive(archive: EditorArchive): Promise<void> {
  const manifest = archive.manifest as { document?: { title?: string } };
  titleEl.textContent = manifest.document?.title ?? "(untitled)";
  titleEl.classList.remove("empty");
  pathEl.textContent = archive.path;
  const opened: OpenSession = {
    path: archive.path,
    manifest: archive.manifest,
    baseline: archive.content,
    allowCellExecution: false,
  };
  // Keep the old pane inert until the new session's content replaces it.
  session = opened;
  runCellsBtn.disabled = true;
  setModified(false);
  await assetStore.loadFromArchive(archive.entries, archive.videos,
    path => window.editorApi.readVideo(archive.videoId, path));
  // The first CodeMirror import may still be rendering another archive.
  if (paneLoading) await paneLoading;
  if (session !== opened) return;
  renderAssetList();
  // Pick up references.json (root-level CSL-JSON) for the cite
  // picker's bibliography validation. AssetStore filters to `assets/`
  // entries only, so we read it straight from the archive map.
  const refsBytes = archive.entries.get("references.json");
  referencesJson = refsBytes ? new TextDecoder().decode(refsBytes) : null;
  loadSnapshotState(archive.entries);
  loadAnnotationsState(archive.entries);
  loadLocaleState(archive.entries);
  opened.allowCellExecution = archive.allowCellExecution;
  if (pane) {
    pane.setContent(archive.content);
  } else {
    paneLoading = createPane(archive.content);
    try {
      pane = await paneLoading;
    } finally {
      paneLoading = undefined;
    }
  }
  if (session !== opened) return;
  setPickersEnabled(true);
  refreshA11y(archive.content);
}

async function saveFlow(): Promise<void> {
  if (!pane || !session) return;
  const original = session;
  let destination = session.path;
  if (needsConversion(session)) {
    const suggested = destination.replace(/\.mdx$/i, ".mdz");
    const selected = await window.editorApi.pickSave(suggested === destination
      ? destination.replace(/\.mdz$/i, "-converted.mdz") : suggested);
    if (!selected || session !== original) return;
    if (!/\.mdz$/i.test(selected)) {
      titleEl.textContent = "Choose a filename ending in .mdz.";
      return;
    }
    destination = selected;
  }
  await assetStore.prepareSave();
  if (session !== original) return;
  const content = pane.getContent();
  // Project the asset store into manifest.assets so the saved archive
  // carries up-to-date paths + content_hashes. We mutate a copy of
  // the manifest, never the open session's reference, so a save
  // failure leaves the in-memory state untouched.
  const manifestCopy: Record<string, unknown> = {
    ...session.manifest,
    assets: assetStore.manifestProjection(session.manifest.assets),
  };
  // Leave untouched locale files byte-for-byte intact in the original map.
  const localeAssets: Array<[string, Uint8Array]> = [];
  for (const path of editedLocaleFiles) {
    const localeText = localeFileText.get(path);
    if (localeText !== undefined) localeAssets.push([path, new TextEncoder().encode(localeText)]);
  }
  const result = await window.editorApi.saveToPath(destination, {
    sourcePath: session.path,
    manifest: manifestCopy,
    content,
    assets: [...assetStore.toEntriesMap().entries(), ...localeAssets],
  });
  if (!result.ok) {
    titleEl.textContent = `Save failed: ${result.error}`;
    return;
  }
  if (session !== original) return;
  session.path = destination;
  pathEl.textContent = destination;
  if ("mdx_version" in manifestCopy) {
    manifestCopy.mdz_version = manifestCopy.mdx_version;
    delete manifestCopy.mdx_version;
  }
  session.manifest = manifestCopy;
  session.baseline = content;
  setModified(false);
}

openBtn.addEventListener("click", () => {
  openFlow().catch((e) => {
    titleEl.textContent = `Error: ${(e as Error).message}`;
  });
});

saveBtn.addEventListener("click", () => {
  saveFlow().catch((e) => {
    titleEl.textContent = `Save error: ${(e as Error).message}`;
  });
});

for (const [m, btn] of Object.entries(modeButtons)) {
  btn.addEventListener("click", () => {
    pane?.setMode(m as ViewMode);
    setModeButtons(m as ViewMode);
  });
}

async function importIpynbFlow(): Promise<void> {
  const ipynbPath = await window.editorApi.pickIpynb();
  if (!ipynbPath) return;
  titleEl.textContent = "Importing notebook…";
  const result = await window.editorApi.importIpynb(ipynbPath);
  if (!result.ok) {
    titleEl.textContent = `Import failed: ${result.error}`;
    titleEl.classList.add("empty");
    return;
  }
  // Successful import — open the produced .mdz directly.
  const opened = await window.editorApi.openFromPath(result.mdzPath);
  if (!opened.ok) {
    titleEl.textContent = `Imported but couldn't reopen: ${opened.error}`;
    return;
  }
  await showArchive(opened.archive);
}

window.editorApi.onMenu("open", () => {
  openFlow().catch(() => undefined);
});
window.editorApi.onMenu("save", () => {
  saveFlow().catch(() => undefined);
});
window.editorApi.onMenu("import-ipynb", () => {
  importIpynbFlow().catch((e) => {
    titleEl.textContent = `Import error: ${(e as Error).message}`;
  });
});

document.body.dataset.mdzReady = "1";
