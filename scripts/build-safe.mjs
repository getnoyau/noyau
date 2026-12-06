// SPDX-License-Identifier: AGPL-3.0-only
// Builds alongside then swaps the folders: the live server never sees an empty dist ("Not found")
// and tabs still on the old version find their old files.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { precompressDirectory } from "../apps/server/http-compression.js";
import { memoryBoundCommand } from "./memory-bound.mjs";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const live = path.join(root, "dist");
const next = path.join(root, `.dist-next-${process.pid}`);
const old = path.join(root, `.dist-old-${process.pid}`);
fs.rmSync(next, { recursive: true, force: true });
const [bin, ...viteArgs] = memoryBoundCommand([process.execPath, path.join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", next, "--emptyOutDir", ...process.argv.slice(2)]);
const vite = spawnSync(bin, viteArgs, { cwd: root, stdio: "inherit" });
if (vite.status !== 0) process.exit(vite.status || 1);

// Files missing from the new build (old JS chunks, dropped APK/IPA): kept.
function keep(from, to) {
  if (!fs.existsSync(from)) return;
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) { fs.mkdirSync(target, { recursive: true }); keep(source, target); }
    else if (!fs.existsSync(target) && (from !== live || entry.name !== "index.html")) { fs.copyFileSync(source, target); const stat = fs.statSync(source); fs.utimesSync(target, stat.atime, stat.mtime); }
  }
}
keep(live, next);
// The server sends these to browsers that accept br/gzip: the entry bundle is ~4x smaller on the wire.
await precompressDirectory(next, { log: (line) => console.log(line) });
// Chunks from old versions kept for 12 h: a tab left open reloads itself (version.json).
// Dozens of builds a day: 7 days filled the disk (nearly 800 MB).
const cutoff = Date.now() - 12 * 36e5;
for (const dir of ["assets"].map((name) => path.join(next, name))) {
  if (fs.existsSync(dir)) for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    if (fs.statSync(file).isFile() && fs.statSync(file).mtimeMs < cutoff) fs.rmSync(file, { force: true });
  }
}
fs.rmSync(old, { recursive: true, force: true });
if (fs.existsSync(live)) fs.renameSync(live, old);
fs.renameSync(next, live);
fs.rmSync(old, { recursive: true, force: true });
