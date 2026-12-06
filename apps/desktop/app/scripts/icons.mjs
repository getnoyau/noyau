// SPDX-License-Identifier: AGPL-3.0-only
// Icônes de l'app depuis apps/web/public/icon.svg : icon.png (1024, macOS et Linux), icon.ico (Windows), tray.png.
// Utilise sharp du dépôt principal (npm ci à la racine) ; les fichiers générés sont commités.
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const out = path.resolve(here, "../build");
const sharp = createRequire(path.join(root, "package.json"))("sharp");
const svg = await fs.readFile(path.join(root, "apps/web/public/icon.svg"));

const png = (size) => sharp(svg, { density: Math.ceil((72 * size) / 512) }).resize(size, size).png().toBuffer();

// ICO avec des PNG embarqués (Windows Vista et suivants).
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, index) => {
    const entry = 6 + index * 16;
    header.writeUInt8(size >= 256 ? 0 : size, entry);
    header.writeUInt8(size >= 256 ? 0 : size, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(data.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((image) => image.data)]);
}

await fs.mkdir(out, { recursive: true });
await fs.writeFile(path.join(out, "icon.png"), await png(1024));
await fs.writeFile(path.join(out, "tray.png"), await png(32));
const sizes = [16, 24, 32, 48, 64, 128, 256];
// Linux: one PNG per hicolor size, since the icon theme ignores 1024x1024 and launchers then show a generic icon.
await fs.mkdir(path.join(out, "icons"), { recursive: true });
for (const size of [16, 24, 32, 48, 64, 128, 256, 512]) await fs.writeFile(path.join(out, "icons", `${size}x${size}.png`), await png(size));
await fs.writeFile(path.join(out, "icon.ico"), ico(await Promise.all(sizes.map(async (size) => ({ size, data: await png(size) })))));
console.log(`Icônes écrites dans ${path.relative(root, out)}`);
