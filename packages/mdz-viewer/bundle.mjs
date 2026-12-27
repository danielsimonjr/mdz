/** Build a standalone extension module and a split browser component. */
import { build } from "vite";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const root = fileURLToPath(new URL(".", import.meta.url));
async function bundle(standalone) {
  const result = await build({
    root,
    configFile: false,
    publicDir: false,
    logLevel: "warn",
    build: {
      target: "es2022",
      outDir: standalone ? "dist" : "dist/web",
      emptyOutDir: !standalone, // Keep the TypeScript modules and declarations.
      lib: {
        entry: standalone ? "src/index.ts" : "src/mdz-viewer.ts",
        formats: ["es"],
        fileName: () => "viewer.js",
      },
      rollupOptions: {
        output: { inlineDynamicImports: standalone, chunkFileNames: "chunk-[hash].js" },
      },
    },
  });
  return [result].flat().flatMap(build => build.output);
}

const standalone = await bundle(true);
const [entry] = standalone;
if (standalone.length !== 1 || entry.type !== "chunk" ||
    entry.imports.length || entry.dynamicImports.length || entry.fileName !== "viewer.js") {
  throw new Error("Expected one standalone viewer.js module with no external imports.");
}

const modules = new Map();
for (const chunk of await bundle(false)) {
  if (chunk.type !== "chunk" || !/^[a-zA-Z0-9_-]+\.js$/.test(chunk.fileName)) {
    throw new Error(`Unexpected browser output: ${chunk.fileName}`);
  }
  modules.set(chunk.fileName, chunk);
}
const initial = new Set();
function visit(name) {
  if (initial.has(name)) return;
  const chunk = modules.get(name);
  if (!chunk) throw new Error(`Missing browser module: ${name}`);
  initial.add(name);
  for (const dependency of chunk.imports) visit(dependency);
}
visit("viewer.js");
let textBytes = 0;
let totalBytes = 0;
for (const [name, chunk] of modules) {
  const size = gzipSync(chunk.code).length;
  totalBytes += size;
  if (initial.has(name)) textBytes += size;
}
console.log(`Browser modules (gzip): ${textBytes} bytes for text, ${totalBytes} bytes total`);
if (textBytes > 90_000 || totalBytes > 250_000) {
  throw new Error("Viewer exceeds gzip budget of 90 kB for text or 250 kB total.");
}
