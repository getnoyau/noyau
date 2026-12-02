// SPDX-License-Identifier: AGPL-3.0-only
// npm « prepare » : construit l'interface pour une installation depuis git (npx github:…), où rien d'autre ne la construit.
// Sans effet quand dist existe déjà ou que l'appelant construit lui-même (installeur, Dockerfile, noyau update).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const skip = process.env.NOYAU_SKIP_PREPARE === "1" || fs.existsSync(path.join(root, "dist", "index.html")) || !fs.existsSync(path.join(root, "node_modules", "vite"));
if (!skip) process.exit(spawnSync(process.execPath, [path.join(root, "scripts", "build-safe.mjs")], { cwd: root, stdio: "inherit" }).status ?? 1);
