// SPDX-License-Identifier: AGPL-3.0-only
// Construit à côté puis échange les dossiers: le serveur en ligne ne voit jamais un dist vide (« Not found »)
// et les onglets encore sur l'ancienne version retrouvent leurs anciens fichiers.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { precompressDirectory } from "../server/http-compression.js";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const live = path.join(root, "dist");
const next = path.join(root, `.dist-next-${process.pid}`);
const old = path.join(root, `.dist-old-${process.pid}`);
fs.rmSync(next, { recursive: true, force: true });
const vite = spawnSync(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", next, "--emptyOutDir", ...process.argv.slice(2)], { cwd: root, stdio: "inherit" });
if (vite.status !== 0) process.exit(vite.status || 1);

// Fichiers absents du nouveau build (anciens morceaux JS, APK/IPA déposés) : gardés.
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
// Morceaux d'anciennes versions gardés 12 h : un onglet resté ouvert se recharge de lui-même (version.json).
// Des dizaines de builds par jour : 7 jours remplissaient le disque (près de 800 Mo).
const cutoff = Date.now() - 12 * 36e5;
for (const dir of ["assets", "courses"].map((name) => path.join(next, name))) {
  if (fs.existsSync(dir)) for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    if (fs.statSync(file).isFile() && fs.statSync(file).mtimeMs < cutoff) fs.rmSync(file, { force: true });
  }
}
fs.rmSync(old, { recursive: true, force: true });
if (fs.existsSync(live)) fs.renameSync(live, old);
fs.renameSync(next, live);
fs.rmSync(old, { recursive: true, force: true });
