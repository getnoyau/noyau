// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { parseServerValue, resolveServerConfig } from "./server-config.js";

test("the test machine is empty by default, one clean line, and settable by file or variable", () => {
  assert.equal(resolveServerConfig({ env: {} }).testMachine, "");
  assert.equal(resolveServerConfig({ file: { testMachine: "desktop" }, env: {} }).testMachine, "desktop");
  assert.equal(resolveServerConfig({ file: { testMachine: "desktop" }, env: { NOYAU_TEST_MACHINE: "lab" } }).testMachine, "lab");
  assert.equal(parseServerValue("test-machine", " desktop\n(ssh ci@desktop) "), "desktop (ssh ci@desktop)");
  assert.equal(parseServerValue("test-machine", "x".repeat(500)).length, 200);
});
