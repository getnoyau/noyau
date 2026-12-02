// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const module = new URL("./threadpool.js", import.meta.url).href;

// Five reads stuck on FIFOs (a stalled network mount) must not freeze every other file access.
test("a few stalled file reads leave the server's thread pool room for the rest", { skip: process.platform === "win32" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-threadpool-"));
  try {
    const fifos = Array.from({ length: 5 }, (_, i) => path.join(dir, `stalled-${i}`));
    for (const fifo of fifos) execFileSync("mkfifo", [fifo]);
    const script = `import ${JSON.stringify(module)};
import fs from "node:fs";
for (const fifo of ${JSON.stringify(fifos)}) fs.open(fifo, "r", () => {});
const result = await Promise.race([fs.promises.stat(${JSON.stringify(dir)}).then(() => "free"), new Promise((resolve) => setTimeout(() => resolve("stuck"), 3000))]);
console.log(result);
process.exit(0);`;
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 10_000, env: { ...process.env, UV_THREADPOOL_SIZE: "" } });
    assert.equal(child.stdout.trim(), "free");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
