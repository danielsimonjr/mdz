import { it, expect, vi, beforeAll, afterAll } from "vitest";
import { DOMParser, parseHTML } from "linkedom";
import { digestHex } from "@mdz-format/validation/archive";
import { zipSync } from "fflate";
import { renderMarkdown } from "./render.js";

const win = parseHTML("<!DOCTYPE html><html><body></body></html>");
beforeAll(() => {
  vi.stubGlobal("DOMParser", DOMParser);
  vi.stubGlobal("HTMLElement", win.HTMLElement);
  vi.stubGlobal("CustomEvent", win.CustomEvent);
  vi.stubGlobal("customElements", win.customElements);
});
afterAll(() => vi.unstubAllGlobals());

function render(markdown: string) {
  const html = renderMarkdown(markdown, { resolveAsset: path => "blob:" + path, language: "ja" });
  return parseHTML("<html><body>" + html + "</body></html>").document.body;
}

it("applies shorthand and combined attributes to exactly the next block", () => {
  const body = render([
    "{:.center}", "", "# Heading", "", "Plain paragraph.", "",
    '{.align-right .highlight #important style="color: red"}', "- one", "- two", "",
    "{:.justify}", "> A quote", "", "{missing-dot}",
  ].join("\n"));
  expect(body.querySelector("h1.align-center")?.textContent).toBe("Heading");
  expect(body.querySelector("p")?.className).toBe("");
  expect(body.querySelector("ul#important.align-right.highlight")).toBeTruthy();
  expect(body.querySelector("blockquote.align-justify")).toBeTruthy();
  expect(body.innerHTML).not.toContain("style=");
  expect(body.textContent).toContain("{missing-dot}");
});

it("gives inline media alignment precedence over the block and container", () => {
  const body = render([
    ":::{.align-center}", "{:.right}", '::video[Demo]{src="demo.mp4" .align-left}', "",
    "{:.right}", "Paragraph.", ":::", "", "Outside.",
  ].join("\n"));
  const figure = body.querySelector("div.align-center figure.align-left");
  expect(figure?.querySelector("video")?.getAttribute("src")).toBe("blob:demo.mp4");
  expect(figure?.classList.contains("align-right")).toBe(false);
  expect(body.querySelector("div p.align-right")?.textContent).toBe("Paragraph.");
  expect(body.lastElementChild?.textContent).toBe("Outside.");
});

it("renders notes, details, heading links, localized labels and TeX source", () => {
  const body = render([
    "::toc{depth=2}", "## Methods", "", ':::details{summary="More"}', "Body.", ":::",
    ':::note{type="tip"}', "**Important**", ":::", '::math[tex="E = mc^2"]', "",
    "::fig{id=graph}", "", "See ::ref[graph].",
  ].join("\n"));
  expect(body.querySelector("nav a")?.getAttribute("href")).toBe("#methods");
  expect(body.querySelector("h2")?.id).toBe("methods");
  expect(body.querySelector("details summary")?.textContent).toBe("More");
  expect(body.querySelector("aside strong")?.textContent).toBe("Important");
  expect(body.querySelector("[role=math]")?.getAttribute("aria-label")).toBe("E = mc^2");
  expect(body.querySelector("a.mdz-ref")?.textContent).toBe("図 1");
});

it("renders task states, definition lists, footnotes and scoped labeled blocks", () => {
  const body = render([
    "::tab{id=data}", "", "| Count |", "|---|", "| 3 |", "", "## Discussion", "",
    "- [x] Completed", "- [ ] Pending", "", "Hz", ": Hertz", "",
    "More[^note].", "", "[^note]: A **note**.",
  ].join("\n"));
  expect(body.querySelector("#data table")).toBeTruthy();
  expect(body.querySelector("#data h2")).toBeNull();
  expect(body.querySelectorAll("li span[role=img]").length).toBe(2);
  expect(body.querySelector("dl dt + dd")?.textContent).toBe("Hertz");
  expect(body.querySelector("sup a")?.getAttribute("href")).toBe("#fn-note");
  expect(body.querySelector("#fn-note strong")?.textContent).toBe("note");
});

it("does not interpret directives or equations inside examples or cached cell output", () => {
  const literal = "::cite[name] $x$";
  const body = render([
    "~~~", "{:.left}", literal, "~~~", "", "`" + literal + "`", "",
    "::cell{language=python}", "```", literal, "```", "",
    "::output{type=text}", "```", literal, "```",
  ].join("\n"));
  expect(body.querySelector("cite,.mdz-math,.align-left")).toBeNull();
  expect(body.querySelectorAll("code").length).toBe(4);
  expect(body.querySelector(".mdz-cell code")?.textContent).toBe(literal);
  expect(body.querySelector(".mdz-output code")?.textContent).toBe(literal);
});

it("checks include pins before section selection and refuses conflicts or unsupported schemes", () => {
  const file = new TextEncoder().encode("# One\n\nVisible\n\n# Two\n\nOther");
  const pin = "sha256:" + digestHex("sha256", file);
  const include = '::include[path="chapter.md" fragment="#one"]{content_hash="' + pin + '"}';
  const options = { archiveEntries: new Map([["chapter.md", file]]), resolveAsset: () => null };
  expect(renderMarkdown(include, options)).toContain("Visible");
  expect(renderMarkdown(include, { ...options, fragmentScheme: "other" })).not.toContain("Visible");
  expect(renderMarkdown(include, { ...options, includes: [
    { id: "chapter", target: "chapter.md", content_hash: "sha256:" + "0".repeat(64) },
  ] })).toContain("include hash verification failed");
  file[file.length - 1] ^= 1;
  expect(renderMarkdown(include, options)).not.toContain("Visible");
});

it("provides external include links without loading remote assets or unsafe schemes", () => {
  const url = "https://example.org/paper.md";
  const body = render(['::include[target="' + url + '"]', "",
    '<img src="https://example.org/track" srcset="https://example.org/x 1x, javascript:alert(1) 2x">',
    "", "[custom](custom://unsafe)", ""].join("\n"));
  expect(body.querySelector(".mdz-include a")?.textContent).toBe("[Included: " + url + "]");
  expect(body.querySelector(".mdz-include a")?.getAttribute("href")).toBe(url);
  expect(body.innerHTML).not.toMatch(/example.org\/(?:x|track)|javascript:|custom:\/\//);
});

it("surfaces author accessibility information, tracks, descriptions and failure state", async () => {
  const { MDZViewerElement } = await import("./mdz-viewer.js");
  const viewer = new MDZViewerElement();
  win.document.body.appendChild(viewer);
  const encode = (text: string) => new TextEncoder().encode(text);
  const bytes = zipSync({
    "manifest.json": encode(JSON.stringify({
      mdz_version: "2.0.0",
      document: {
        title: "Study", id: "00000000-0000-4000-8000-000000000001",
        created: "2025-01-01T00:00:00Z", modified: "2025-01-02T00:00:00Z",
        accessibility: { features: ["captions", "long-description", "sign-language"],
          api_compliance: ["WCAG-2.2-AA"], content_warnings: ["flashing"] },
      },
      content: { entry_point: "main.md" },
      assets: {
        images: [{ path: "plot.png", alt_text: "Plot", accessibility: { long_description_path: "plot.md" } }],
        video: [{ path: "clip.mp4", captions: [{ language: "en", path: "captions.vtt" }],
          accessibility: { transcript: "script.txt" } }],
      },
    })),
    "main.md": encode('![](plot.png)\n\n::video[Clip]{src="clip.mp4"}'),
    "plot.png": encode("png"), "plot.md": encode("Long description of plot"),
    "clip.mp4": encode("video"), "captions.vtt": encode("WEBVTT"), "script.txt": encode("Spoken words"),
  });
  await viewer.setArchive(bytes);
  const root = viewer.shadowRoot!;
  expect(root.querySelector(".mdz-status")?.textContent).toBe("");
  expect(root.querySelector("img")?.getAttribute("alt")).toBe("Plot");
  expect(root.querySelector("video track[kind=captions]")?.getAttribute("src")).toMatch(/^blob:/);
  expect(root.querySelector(".mdz-content")?.textContent).toContain("Long description of plot");
  expect(root.querySelector(".mdz-content")?.textContent).toContain("Spoken words");
  const summary = root.querySelector(".mdz-accessibility")?.textContent;
  expect(summary).toContain("flashing");
  expect(summary).toContain("Features not confirmed — sign-language");
  await viewer.setArchive(encode("invalid"));
  expect(root.querySelector(".mdz-content")?.textContent).toBe("");
  expect(root.querySelector(".mdz-status")?.getAttribute("data-status")).toBe("error");
  viewer.remove();
});
