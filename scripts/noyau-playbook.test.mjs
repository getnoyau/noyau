// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { parseFlags, questionBody } from "./noyau-playbook.mjs";

const ask = (...args) => questionBody(parseFlags(["--run", "pbr-1", "--question", "Which one?", ...args]));

test("--option keeps a comma inside a choice; --options keeps splitting on it", () => {
  assert.deepEqual(ask("--option", "Yes, publish it", "--option", "No, wait").options, ["Yes, publish it", "No, wait"]);
  assert.deepEqual(ask("--options", "A, B").options, ["A", "B"]);
  assert.equal(ask().options, undefined);
  assert.throws(() => ask("--option", "A", "--options", "B,C"), /not both/);
});
