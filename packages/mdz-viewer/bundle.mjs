/** Build one offline ESM file for the Worker and the browser extension. */
import { build } from "vite";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const result = await build({
  root,
  configFile: false,
  publicDir: false,
  logLevel: "warn",
  build: {
    target: "es2022",
    emptyOutDir: false, // Keep the TypeScript modules and declarations.
    lib: { entry: "src/index.ts", formats: ["es"], fileName: () => "viewer.js" },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
const outputs = [result].flat().flatMap(build => build.output);
const [bundle] = outputs;
if (outputs.length !== 1 || bundle.type !== "chunk" ||
    bundle.imports.length || bundle.dynamicImports.length || bundle.fileName !== "viewer.js") {
  throw new Error("Expected one standalone viewer.js module with no external imports.");
}
