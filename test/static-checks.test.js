// SPDX-License-Identifier: AGPL-3.0-only
// Static checks that catch errors before any test runs: JSDoc types of the opted-in files.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const run = (script) => spawnSync(process.execPath, [script], { cwd: ROOT, encoding: "utf8" });

test("typecheck: every file starting with // @ts-check is free of type errors", { timeout: 180_000 }, () => {
  const result = run("scripts/typecheck.mjs");
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}\nFix the errors above or run: npm run typecheck`);
});
