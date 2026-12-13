// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const BIN = path.resolve(import.meta.dirname, "..", "packages", "getnoyau", "bin", "getnoyau.mjs");

test("getnoyau: the installer runs from a private folder that is removed afterwards", { skip: process.platform === "win32" }, async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-getnoyau-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const script = 'echo "script=$0"; echo "args=$*"; ls -ld "$(dirname "$0")" | cut -c1-10; exit 7';
  const preload = path.join(dir, "preload.mjs");
  await fs.writeFile(preload, `globalThis.fetch = async () => new Response(${JSON.stringify(script)});\n`);
  const tmp = path.join(dir, "tmp");
  await fs.mkdir(tmp);
  await fs.chmod(tmp, 0o777);
  const run = spawnSync(process.execPath, ["--import", preload, BIN, "install", "--beta"], { encoding: "utf8", env: { ...process.env, TMPDIR: tmp } });
  assert.equal(run.status, 7, run.stderr);
  const file = /script=(.+)/.exec(run.stdout)[1];
  assert.equal(path.basename(file), "install.sh");
  assert.equal(path.dirname(path.dirname(file)), tmp);
  assert.match(run.stdout, /args=--beta\ndrwx------/);
  assert.deepEqual(await fs.readdir(tmp), []);
});
