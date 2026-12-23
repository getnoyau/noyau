// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { askFramesIsolated } from "./native-frame-guard.js";

test("frames count as isolated only when the app binary answers exactly true", async () => {
  const answers = [[{ framesIsolated: true }, true], [{ framesIsolated: false }, false], [{ framesIsolated: "true" }, false], [{ api: 2 }, false], [undefined, false]];
  for (const [info, expected] of answers) assert.equal(await askFramesIsolated({ info: async () => info }), expected);
});

test("an app without the plugin, or whose plugin fails, does not count as isolated", async () => {
  assert.equal(await askFramesIsolated({ info: async () => { throw new Error("not implemented"); } }), false);
  assert.equal(await askFramesIsolated({}), false);
});
