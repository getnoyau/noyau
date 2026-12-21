// SPDX-License-Identifier: AGPL-3.0-only
// Runs the computer-control bench on the signed-in Windows desktop (run it in the interactive session: a scheduled task with
// /IT, or a terminal on the desktop; an ssh session has no screen). Usage: node run-bench.mjs [bench.mjs options]
// CHROME_BIN overrides the browser (default: Google Chrome from its usual folders).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const candidates = [process.env["ProgramFiles"], process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA].filter(Boolean).map((root) => path.join(root, "Google", "Chrome", "Application", "chrome.exe"));
const chrome = process.env.CHROME_BIN || candidates.find((file) => fs.existsSync(file));
if (!chrome) { console.error("Google Chrome is not installed: set CHROME_BIN."); process.exit(2); }
const result = spawnSync(process.execPath, [path.join(here, "..", "bench.mjs"), ...process.argv.slice(2)], {
  stdio: "inherit",
  // The fake sites listen on IPv4 only; this Windows resolves localhost to ::1 alone.
  env: { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ""} --require ${JSON.stringify(path.join(here, "localhost-ipv4.cjs"))}`.trim(), CHROME_BIN: chrome, BENCH_HELPERS: path.join(here, "helpers-windows.mjs") },
});
process.exit(result.status ?? 1);
