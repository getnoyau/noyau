// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { changedNames, isUnsafeTest, readyProblem, RULE_TESTS } from "./ready.mjs";

const SHA = "a".repeat(40);

test("the queue takes a commit only with its own green result", (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "ready-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const keep = (value) => fs.writeFileSync(path.join(folder, `${SHA}.json`), typeof value === "string" ? value : JSON.stringify(value));
  assert.match(readyProblem("fix/x", SHA, folder), /not run on this commit.*npm run ready/);
  keep({ sha: SHA, ok: true });
  assert.equal(readyProblem("fix/x", SHA, folder), "");
  assert.match(readyProblem("fix/x", "b".repeat(40), folder), /not run on this commit/);
  keep({ sha: SHA, ok: false, failed: ["lint", "bundle budget"] });
  assert.match(readyProblem("fix/x", SHA, folder), /red \(lint, bundle budget\)/);
  keep({ sha: "b".repeat(40), ok: true });
  assert.notEqual(readyProblem("fix/x", SHA, folder), "");
  keep("{");
  assert.notEqual(readyProblem("fix/x", SHA, folder), "");
});

test("the names that changed: declared on a changed line, or around it", () => {
  const diff = ["--- a/x.js", "+++ b/x.js", "@@ -4 +4 @@ export async function goBackOnce(page) {", "-  return 1;", "+  return 2;", "@@ -9,0 +10 @@", "+export const windowsOfPage = () => [];", "+  const insideOnly = 1;", "+const id = 3;"].join("\n");
  assert.deepEqual(changedNames(diff), ["goBackOnce", "windowsOfPage"]);
});

test("a test that starts a Noyau or stops processes never runs beside the live server", () => {
  const files = {
    "apps/server/plain.test.js": 'import { add } from "./add.js";',
    "apps/server/add.js": "export const add = 1; // tmux",
    "apps/server/direct.test.js": "execFileSync('tmux', ['list-sessions'])",
    "apps/server/hidden.test.js": 'import { boot } from "./test-support/boot.js";',
    "apps/server/test-support/boot.js": 'import { startRealServer } from "./real-server.js";',
    "apps/server/stops.test.js": 'import { stop } from "./stop.js";',
    "apps/server/stop.js": "export const stop = (pid) => process.kill(pid);",
  };
  const unsafe = Object.keys(files).filter((file) => file.endsWith(".test.js") && isUnsafeTest(file, (name) => files[name]));
  assert.deepEqual(unsafe, ["apps/server/direct.test.js", "apps/server/hidden.test.js", "apps/server/stops.test.js"]);
});

test("the rules that read every source are where ready looks for them", () => {
  assert.deepEqual(RULE_TESTS.filter((file) => !fs.existsSync(path.resolve(import.meta.dirname, "..", file))), []);
});
