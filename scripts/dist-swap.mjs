// SPDX-License-Identifier: AGPL-3.0-only
// Puts a finished web build in place of dist/ in one rename: the live server never sees an empty dist ("Not found")
// and tabs still on the old version find their old files. The build may come from this machine (build-safe.mjs) or from another one.
import fs from "node:fs";
import path from "node:path";
import { precompressDirectory } from "../apps/server/http-compression.js";

// Chunks from old versions kept for 12 h: a tab left open reloads itself (version.json).
// Dozens of builds a day: 7 days filled the disk (nearly 800 MB).
const KEPT_CHUNKS_MS = 12 * 36e5;

// Files missing from the new build (old JS chunks, dropped APK/IPA): kept.
function keep(from, to, isRoot = true) {
  if (!fs.existsSync(from)) return;
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) { fs.mkdirSync(target, { recursive: true }); keep(source, target, false); }
    else if (!fs.existsSync(target) && (!isRoot || entry.name !== "index.html")) { fs.copyFileSync(source, target); const stat = fs.statSync(source); fs.utimesSync(target, stat.atime, stat.mtime); }
  }
}

/** Swaps the build in `next` (same filesystem) into `live`; `next` is consumed. */
export async function swapDist({ live, next, old = `${next}-old`, now = Date.now(), log = (line) => console.log(line) }) {
  if (!fs.existsSync(path.join(next, "index.html"))) throw new Error(`${next} has no index.html: not a finished build.`);
  keep(live, next);
  // The server sends these to browsers that accept br/gzip: the entry bundle is ~4x smaller on the wire.
  await precompressDirectory(next, { log });
  const assets = path.join(next, "assets");
  if (fs.existsSync(assets)) for (const name of fs.readdirSync(assets)) {
    const file = path.join(assets, name);
    const stat = fs.statSync(file);
    if (stat.isFile() && stat.mtimeMs < now - KEPT_CHUNKS_MS) fs.rmSync(file, { force: true });
  }
  fs.rmSync(old, { recursive: true, force: true });
  if (fs.existsSync(live)) fs.renameSync(live, old);
  fs.renameSync(next, live);
  fs.rmSync(old, { recursive: true, force: true });
}
