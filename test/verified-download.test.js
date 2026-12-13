// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const scripts = path.resolve(import.meta.dirname, "..", "scripts");

test("a downloaded engine file is kept only when its checksum is the pinned one", { skip: process.platform !== "linux" }, async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-download-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const source = path.join(dir, "source");
  await fs.writeFile(source, "model");
  const sha = crypto.createHash("sha256").update("model").digest("hex");
  const download = (file, digest) => run("bash", ["-c", 'set -euo pipefail; . "$1"; verified_download "$2" "$3" "$4"', "bash", path.join(scripts, "verified-download.sh"), path.join(dir, file), digest, pathToFileURL(source).href]);
  await download("good", sha);
  assert.equal(await fs.readFile(path.join(dir, "good"), "utf8"), "model");
  await assert.rejects(download("bad", "0".repeat(64)), /Checksum mismatch/);
  await assert.rejects(download("unpinned", ""), /Checksum mismatch/);
  assert.deepEqual((await fs.readdir(dir)).sort(), ["good", "source"]);
});

test("voice and local model installers download nothing without a pinned checksum", async () => {
  for (const name of ["voice-install.sh", "local-llm-install.sh"]) {
    const text = await fs.readFile(path.join(scripts, name), "utf8");
    assert.doesNotMatch(text, /curl [^\n]* -o |resolve\/main/, name);
    assert.ok(text.includes("verified_download"), name);
  }
});
