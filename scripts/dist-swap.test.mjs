// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { swapDist } from "./dist-swap.mjs";

const HOUR = 36e5;

function folder(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-dist-swap-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, { text, ageHours = 0 }] of Object.entries(files)) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    const time = new Date(Date.now() - ageHours * HOUR);
    fs.utimesSync(file, time, time);
  }
  return { live: path.join(root, "dist"), next: path.join(root, "next"), root };
}

test("the new build replaces dist; recent old chunks stay for open tabs, old ones go", async (t) => {
  const { live, next, root } = folder(t, {
    "dist/index.html": { text: "old" }, "dist/assets/recent.js": { text: "r", ageHours: 2 }, "dist/assets/stale.js": { text: "s", ageHours: 13 }, "dist/app.apk": { text: "apk", ageHours: 500 },
    "next/index.html": { text: "new" }, "next/assets/new.js": { text: "x".repeat(5000) },
  });
  await swapDist({ live, next, log: () => {} });
  assert.equal(fs.readFileSync(path.join(live, "index.html"), "utf8"), "new");
  assert.deepEqual(fs.readdirSync(path.join(live, "assets")).sort(), ["new.js", "new.js.br", "new.js.gz", "recent.js"]);
  assert.ok(fs.existsSync(path.join(live, "app.apk")));
  assert.deepEqual(fs.readdirSync(root), ["dist"]);
});

test("an unfinished build never replaces dist", async (t) => {
  const { live, next } = folder(t, { "dist/index.html": { text: "old" }, "next/assets/a.js": { text: "a" } });
  await assert.rejects(swapDist({ live, next, log: () => {} }), /no index\.html/);
  assert.equal(fs.readFileSync(path.join(live, "index.html"), "utf8"), "old");
});
