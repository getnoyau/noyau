// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { capturePage } from "./capture.js";

test("a capture browser that never answers fails in time and is ended", { timeout: 10_000 }, async () => {
  const never = () => new Promise(() => {});
  const browser = { newContext: never, close: never };
  const killed = [];
  await assert.rejects(capturePage({ url: "https://example.com/", check: async () => "93.184.216.34", launch: async () => browser, kill: (target) => killed.push(target), timeoutMs: 20, graceMs: 20 }), { statusCode: 504 });
  assert.deepEqual(killed, [browser]);
});
