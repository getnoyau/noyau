// SPDX-License-Identifier: AGPL-3.0-only
// npm "prepare": builds the UI for an install from git (npx github:...), where nothing else builds it.
// No effect when dist already exists or the caller builds it itself (installer, Dockerfile, noyau update).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const skip = process.env.NOYAU_SKIP_PREPARE === "1" || fs.existsSync(path.join(root, "dist", "index.html")) || !fs.existsSync(path.join(root, "node_modules", "vite"));
if (!skip) process.exit(spawnSync(process.execPath, [path.join(root, "scripts", "build-safe.mjs")], { cwd: root, stdio: "inherit" }).status ?? 1);
