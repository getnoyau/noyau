// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { onTeardown, removeTempDir } from "../apps/server/test-support/teardown.js";

// Needs a Mac with a session (WebKit): NOYAU_SWIFT_TESTS=1 node --test test/ios-frame-guard.test.js
const canRun = process.platform === "darwin" && process.env.NOYAU_SWIFT_TESTS === "1";

test("iOS: only the app's page in the main frame reaches native code", { skip: !canRun && "needs a Mac and NOYAU_SWIFT_TESTS=1", timeout: 180_000 }, async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "frame-guard-"));
  onTeardown(t, () => removeTempDir(dir));
  const main = path.join(dir, "main.swift");
  await fs.copyFile("test/fixtures/frame-guard-check.swift", main);
  execFileSync("swiftc", ["-o", path.join(dir, "check"), "apps/mobile/ios/App/App/NoyauFrameGuard.swift", main]);
  const reached = async (mode) => JSON.parse((await promisify(execFile)(path.join(dir, "check"), [mode])).stdout);
  const [guarded, open] = await Promise.all([reached("guarded"), reached("open")]);
  assert.deepEqual(guarded, ["main", "prompt-main"]);
  for (const name of ["same-origin-frame", "preview", "prompt-preview", "left-preview", "navigated", "foreign-main"]) assert.ok(open.includes(name), `without the guard, ${name} gets through`);
});
