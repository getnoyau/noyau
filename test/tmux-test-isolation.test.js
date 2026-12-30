// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// A test that points a TmuxController at its own socket by hand leaves a tmux server behind when a launch
// watcher outlives the test: isolateTmux (apps/server/test-support/isolated-tmux.js) closes it first.
test("tests put TmuxController on a test socket only through isolateTmux", () => {
  const files = ["apps", "packages", "scripts", "test"].flatMap((root) => fs.readdirSync(root, { recursive: true })
    .filter((name) => /\.test\.m?js$/.test(name) && !name.includes("node_modules")).map((name) => path.join(root, name)));
  assert.ok(files.length > 100);
  const manual = files.filter((file) => /\.run = \(args\) => run\("tmux", \["-S"/.test(fs.readFileSync(file, "utf8")));
  assert.deepEqual(manual, []);
});

test("tests with a tmux of their own keep its socket in a short folder", () => {
  const files = ["apps/server", "test", "e2e"].flatMap((root) => fs.readdirSync(root, { recursive: true })
    .filter((name) => /\.(js|mjs)$/.test(name) && !name.includes("node_modules")).map((name) => path.join(root, name)));
  const ownsSocket = /isolateTmux\(t|TMUX_TMPDIR: (directory|path\.join\(dir,)|"-S", socket|-S '\$\{dir\}/;
  const long = files.filter((file) => file !== path.join("test", "tmux-test-isolation.test.js")).filter((file) => {
    const text = fs.readFileSync(file, "utf8");
    return ownsSocket.test(text) && /mkdtemp/.test(text) && !text.includes("shortTmpDir(");
  });
  assert.deepEqual(long, [], "take the folder from apps/server/test-support/short-tmp.js");
});
