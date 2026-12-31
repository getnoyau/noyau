// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { collectGarbageInWorkers } from "../e2e/helpers/collect-garbage.mjs";

const HELPER = new URL("../e2e/helpers/collect-garbage.mjs", import.meta.url).href;
// Prints whether an object nobody holds any more is still in memory after 300 ms, then ends by itself: the timer must not keep the process.
const run = (env) => execFileSync(process.execPath, ["--input-type=module", "-e", `
import { collectGarbageInWorkers } from ${JSON.stringify(HELPER)};
collectGarbageInWorkers(process.env, 50);
const dropped = new WeakRef({ size: 1 });
setTimeout(() => console.log(dropped.deref() ? "kept" : "collected"), 300);
`], { env: { PATH: process.env.PATH, ...env }, encoding: "utf8", timeout: 10_000 }).trim();

test("the garbage of a Playwright worker is collected regularly, and the main process is left alone", () => {
  assert.equal(run({ TEST_WORKER_INDEX: "0" }), "collected");
  assert.equal(run({}), "kept");
  assert.equal(collectGarbageInWorkers({}), null);
});
