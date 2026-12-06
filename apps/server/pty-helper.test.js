// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ensurePtyHelper } from "./pty-helper.js";

test("macOS: the node-pty spawn-helper becomes executable, other systems are left alone", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "pty-helper-"));
  try {
    const helper = path.join(dir, "prebuilds", "darwin-arm64", "spawn-helper");
    await fs.mkdir(path.dirname(helper), { recursive: true });
    await fs.writeFile(helper, "", { mode: 0o600 });
    const resolve = () => path.join(dir, "package.json");
    assert.deepEqual(ensurePtyHelper({ platform: "linux", arch: "arm64", resolve }), []);
    assert.equal((await fs.stat(helper)).mode & 0o777, 0o600);
    assert.deepEqual(ensurePtyHelper({ platform: "darwin", arch: "arm64", resolve }), [helper]);
    assert.equal((await fs.stat(helper)).mode & 0o111, 0o111);
    assert.deepEqual(ensurePtyHelper({ platform: "darwin", arch: "arm64", resolve }), []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
