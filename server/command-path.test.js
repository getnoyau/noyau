// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { newestBinary, parseSemver } from "./command-path.js";

test("parseSemver extracts semantic version from CLI output", () => {
  assert.deepEqual(parseSemver("codex-cli 0.172.0\n"), [0, 172, 0]);
  assert.deepEqual(parseSemver("2.1.45 (Claude Code)"), [2, 1, 45]);
  assert.equal(parseSemver("unknown"), null);
});

test("newestBinary prefers the highest SemVer when multiple installations exist", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-bin-"));
  try {
    const oldDir = path.join(dir, "npm-global", "bin");
    const newDir = path.join(dir, "nvm", "bin");
    await fs.mkdir(oldDir, { recursive: true });
    await fs.mkdir(newDir, { recursive: true });
    const oldBin = path.join(oldDir, "codex");
    const newBin = path.join(newDir, "codex");
    await fs.writeFile(oldBin, "#!/bin/sh\necho 'codex-cli 0.146.0'\n", { mode: 0o755 });
    await fs.writeFile(newBin, "#!/bin/sh\necho 'codex-cli 0.172.0'\n", { mode: 0o755 });
    const chosen = await newestBinary("codex", { env: { PATH: `${oldDir}${path.delimiter}${newDir}` }, home: dir });
    assert.equal(chosen, newBin);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
