/** §11.5 identifies a kernel by the ID referenced from a cell. */
interface KernelSpec {
  id: string;
  language: string;
  version?: string;
  requirements?: string[];
  spec_path?: string;
}

interface Interactivity {
  kernels?: KernelSpec[];
  [key: string]: unknown;
}

/** Preserve imported kernel versions, requirements and other interactivity settings. */
export function mergeKernelDeclaration(
  manifest: Record<string, unknown>,
  ids: readonly string[],
): Interactivity {
  const existing = (manifest.interactivity ?? {}) as Interactivity;
  const kernels = [...(existing.kernels ?? [])];
  for (const id of ids) {
    if (!kernels.some(kernel => kernel.id === id)) {
      kernels.push({ id, language: "python" });
    }
  }
  return { ...existing, kernels };
}
