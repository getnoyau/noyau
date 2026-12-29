// SPDX-License-Identifier: AGPL-3.0-only
// The hosted relay keeps its tests in its own package (*.it.mjs): they run here, or nothing ever runs them.
// The public export has no apps/connect.
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const relay = fileURLToPath(new URL("../apps/connect/", import.meta.url));
const files = fs.existsSync(`${relay}tests`) ? fs.readdirSync(`${relay}tests`).filter((name) => name.endsWith(".it.mjs")).sort() : [];
const installed = (name) => { try { createRequire(`${relay}package.json`).resolve(name); return true; } catch { return false; } };

for (const file of files) {
  const source = fs.readFileSync(`${relay}tests/${file}`, "utf8");
  const missing = ["miniflare", "esbuild"].filter((name) => source.includes(`from "${name}"`) && !installed(name));
  test(`relay: ${file}`, { skip: missing.length ? `${missing.join(", ")} missing: run npm ci in apps/connect` : false }, async () => {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT; // the child reports its own results and exit code
    await exec(process.execPath, [`${relay}tests/${file}`], { cwd: relay, env, maxBuffer: 16 * 1024 * 1024, timeout: 240_000 });
  });
}
