// SPDX-License-Identifier: AGPL-3.0-only
// Builds alongside then swaps the folders (dist-swap.mjs): the live server never sees an empty dist.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { swapDist } from "./dist-swap.mjs";
import { memoryBoundCommand } from "./memory-bound.mjs";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const next = path.join(root, `.dist-next-${process.pid}`);
fs.rmSync(next, { recursive: true, force: true });
const [bin, ...viteArgs] = memoryBoundCommand([process.execPath, path.join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", next, "--emptyOutDir", ...process.argv.slice(2)]);
const vite = spawnSync(bin, viteArgs, { cwd: root, stdio: "inherit" });
if (vite.status !== 0) process.exit(vite.status || 1);
await swapDist({ live: path.join(root, "dist"), next, old: path.join(root, `.dist-old-${process.pid}`) });
