/** Rasterize the shared, font-independent vector using the editor's locked Sharp. */
import { createRequire } from "node:module";
import { writeFile, readFile } from "node:fs/promises";

const root = new URL("../../", import.meta.url);
const sharp = createRequire(new URL("editor-desktop/package.json", root))("sharp");
const svg = await readFile(new URL("mdz.svg", import.meta.url));
const write = (name, bytes) => writeFile(new URL(name, root), bytes);
const sizes = [16, 32, 48, 64, 128, 256, 512];
const images = new Map();
for (const size of sizes) {
  const png = await sharp(svg).resize(size).png({ compressionLevel: 9 }).toBuffer();
  images.set(size, png);
  if ([16, 48, 128].includes(size)) await write(`browser-extension/icons/icon-${size}.png`, png);
}
await write("editor-desktop/build-resources/icon.png", images.get(512));

// ICO directories use zero to encode 256px. Windows Vista and later accept PNG frames.
const frames = sizes.filter(size => size <= 256);
const header = Buffer.alloc(6 + frames.length * 16);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(frames.length, 4);
let offset = header.length;
for (const [i, size] of frames.entries()) {
  const start = 6 + i * 16;
  header[start] = header[start + 1] = size % 256;
  header.writeUInt16LE(1, start + 4);
  header.writeUInt16LE(32, start + 6);
  header.writeUInt32LE(images.get(size).length, start + 8);
  header.writeUInt32LE(offset, start + 12);
  offset += images.get(size).length;
}
const ico = Buffer.concat([header, ...frames.map(size => images.get(size))]);
for (const name of ["icon", "installer", "uninstaller", "installer-header"]) {
  await write(`editor-desktop/build-resources/${name}.ico`, ico);
}
