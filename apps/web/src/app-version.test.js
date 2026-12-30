// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { APP_VERSION, learnVersion } from "./app-version.js";

test("the page keeps its own version, or learns it only from the build it runs", async () => {
  assert.equal(learnVersion({ version: "9.9.9", entry: "/assets/a.js" }, "/assets/a.js"), APP_VERSION, "a version put in at build time wins");
  globalThis.__NOYAU_VERSION__ = "";
  const served = await import("./app-version.js?served");
  delete globalThis.__NOYAU_VERSION__;
  assert.equal(served.learnVersion(null, "/assets/a.js"), "");
  assert.equal(served.learnVersion({ entry: "/assets/a.js" }, "/assets/a.js"), "", "not told to a stranger");
  assert.equal(served.learnVersion({ version: "2.0.0", entry: "/assets/b.js" }, "/assets/a.js"), "", "the server runs another build");
  assert.equal(served.learnVersion({ version: "2.0.0", entry: "/assets/a.js" }, "/assets/a.js"), "2.0.0");
});
