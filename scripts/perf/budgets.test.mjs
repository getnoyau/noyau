// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkViews, lazyViewSizes, overCeiling } from "./budgets.mjs";

test("lazyViewSizes counts only what a view adds to the first paint", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-budgets-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, ".vite"));
  fs.mkdirSync(path.join(dir, "assets"));
  fs.writeFileSync(path.join(dir, "assets/index.js"), "console.log('entry');".repeat(50));
  fs.writeFileSync(path.join(dir, "assets/shared.js"), "export const shared = 1;".repeat(400));
  fs.writeFileSync(path.join(dir, "assets/view.js"), Array.from({ length: 2000 }, (_, index) => `export const v${index} = ${index * 7919};`).join("\n"));
  fs.writeFileSync(path.join(dir, "assets/panel-abc.js"), "export const panel = 2;");
  fs.writeFileSync(path.join(dir, ".vite/manifest.json"), JSON.stringify({
    "index.html": { file: "assets/index.js", isEntry: true, imports: ["_shared.js"] },
    "_shared.js": { file: "assets/shared.js" },
    "src/view.jsx": { file: "assets/view.js", isDynamicEntry: true, imports: ["_shared.js"] },
    "_panel-abc.js": { file: "assets/panel-abc.js", name: "panel", isDynamicEntry: true },
    "../../node_modules/x/web.js": { file: "assets/panel-abc.js", isDynamicEntry: true },
  }));
  const sizes = lazyViewSizes(dir);
  assert.deepEqual(Object.keys(sizes), ["chunk:panel", "src/view.jsx"]);
  assert.ok(sizes["src/view.jsx"] > 1000, "the view's own chunk counts");
  assert.ok(sizes["src/view.jsx"] < fs.statSync(path.join(dir, "assets/view.js")).size, "gzip size, shared chunk excluded");
});

test("checkViews fails past the tolerance and on a large view without a budget", () => {
  const budget = { tolerance: 0.05, views: { "src/a.jsx": 100_000, "src/b.jsx": 4_000 } };
  assert.deepEqual(checkViews({ "src/a.jsx": 104_000, "src/b.jsx": 4_900, "src/small.jsx": 9_000 }, budget), []);
  const problems = checkViews({ "src/a.jsx": 106_000, "src/new.jsx": 20_000 }, budget);
  assert.equal(problems.length, 2);
  assert.match(problems[0], /src\/a\.jsx.*\+6 %/);
  assert.match(problems[1], /src\/new\.jsx.*no budget/);
});

test("overCeiling applies the tolerance", () => {
  assert.equal(overCeiling(1_100, { budget: 1_000, tolerance: 0.1 }), false);
  assert.equal(overCeiling(1_101, { budget: 1_000, tolerance: 0.1 }), true);
});
