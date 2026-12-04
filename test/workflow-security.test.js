// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";

test("external GitHub actions are pinned to immutable commits", async () => {
  for (const name of await readdir(new URL("../.github/workflows/", import.meta.url))) {
    if (!/\.ya?ml$/.test(name)) continue;
    const text = await readFile(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8");
    for (const [, action] of text.matchAll(/^\s*-?\s*uses:\s*([^\s#]+)/gm)) {
      if (action.startsWith("./") || action.startsWith("docker://")) continue;
      assert.match(action, /@[a-f0-9]{40}$/, `${name}: ${action}`);
    }
  }
});

test("workflows install dependencies without lifecycle scripts, rebuilding only an allowlist", async () => {
  let installs = 0;
  for (const name of await readdir(new URL("../.github/workflows/", import.meta.url))) {
    if (!/\.ya?ml$/.test(name)) continue;
    const text = await readFile(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8");
    for (const [, line] of text.matchAll(/^\s*(?:-\s*)?(?:run:\s*)?(npm (?:ci|install|i)\b.*)$/gm)) {
      installs += 1;
      assert.match(line, /--ignore-scripts/, `${name}: ${line}`);
    }
    for (const [, packages] of text.matchAll(/npm rebuild\b(.*)$/gm)) {
      const names = packages.trim().split(/\s+/).filter(Boolean);
      assert.ok(names.length > 0, `${name}: npm rebuild must name its packages`);
      for (const item of names) assert.ok(["node-pty", "esbuild"].includes(item), `${name}: ${item} is not allowlisted`);
    }
  }
  assert.ok(installs >= 7);
});

test("CI audits both lockfiles", async () => {
  const text = await readFile(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  assert.match(text, /run: npm audit --audit-level=high --omit=dev\n\s*- working-directory: apps\/desktop\/app\n\s*run: npm audit --audit-level=high --omit=dev/);
});
