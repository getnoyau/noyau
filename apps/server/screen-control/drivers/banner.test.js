// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createBanner } from "./banner.js";

function fakeLaunch() {
  const launched = [];
  const launch = (_command, _args, options) => {
    const child = Object.assign(new EventEmitter(), { env: options.env, lines: [], isEnded: false });
    child.stdin = Object.assign(new EventEmitter(), { write: (line) => child.lines.push(JSON.parse(line)), end: () => { child.isEnded = true; } });
    launched.push(child);
    return child;
  };
  return { launch, launched };
}

test("one helper shows the banner, renames it and ends when it is taken down", () => {
  const { launch, launched } = fakeLaunch();
  const banner = createBanner({ env: { DISPLAY: ":1" }, launch });
  banner({ name: "Ada" });
  banner({ name: "Bo" });
  banner(null);
  assert.equal(launched.length, 1);
  assert.deepEqual(launched[0].lines, [{ name: "Ada" }, { name: "Bo" }]);
  assert.equal(launched[0].isEnded, true);
  assert.equal(launched[0].env.GDK_BACKEND, "x11");
  assert.equal(launched[0].env.NO_AT_BRIDGE, "1");
});

test("a helper that died is started again at the next change, and no X display means no helper", () => {
  const { launch, launched } = fakeLaunch();
  const banner = createBanner({ env: { DISPLAY: ":1" }, launch });
  banner({ name: "Ada" });
  launched[0].emit("exit", 1);
  banner({ name: "Ada" });
  assert.equal(launched.length, 2);
  createBanner({ env: {}, launch })({ name: "Ada" });
  assert.equal(launched.length, 2);
});
