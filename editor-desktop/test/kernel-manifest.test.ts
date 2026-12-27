import { describe, it, expect } from "vitest";
import { mergeKernelDeclaration } from "../src/renderer/kernel-manifest.js";

describe("mergeKernelDeclaration", () => {
  it("declares each referenced kernel once in interactivity.kernels", () => {
    expect(mergeKernelDeclaration({}, ["pyodide", "python3", "pyodide"])).toEqual({
      kernels: [
        { id: "pyodide", language: "python" },
        { id: "python3", language: "python" },
      ],
    });
  });

  it("preserves kernel requirements and interactivity settings without mutating the input", () => {
    const kernels = [
      { id: "r", language: "r" },
      { id: "python3", language: "python", version: "3.11", requirements: ["numpy"] },
    ];
    const interactivity = { kernels, fallback_behavior: "show-cached-output" };
    const out = mergeKernelDeclaration({ interactivity }, ["python3", "pyodide"]);
    expect(out).toEqual({ ...interactivity, kernels: [...kernels, { id: "pyodide", language: "python" }] });
    expect(kernels).toHaveLength(2);
  });
});
