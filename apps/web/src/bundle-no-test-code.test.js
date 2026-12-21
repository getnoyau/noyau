// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

// A glob that picks up a *.test.js file puts node:test in the browser bundle and the app never starts. Checked on a built dist when there is one.
test("the built web bundle holds no node:test import", (context) => {
  const assets = new URL("../../../dist/assets/", import.meta.url);
  if (!fs.existsSync(assets)) return context.skip("no build in dist/");
  const offenders = fs.readdirSync(assets).filter((file) => file.endsWith(".js") && fs.readFileSync(new URL(file, assets), "utf8").includes("node:test"));
  assert.deepEqual(offenders, []);
});
