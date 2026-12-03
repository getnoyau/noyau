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

test("desktop builds install dependencies without lifecycle scripts", async () => {
  const text = await readFile(new URL("../.github/workflows/desktop.yml", import.meta.url), "utf8");
  const installs = [...text.matchAll(/^\s*run:\s*(npm (?:ci|install)\b.*)$/gm)].map(([, line]) => line);
  assert.ok(installs.length > 0);
  for (const line of installs) assert.match(line, /--ignore-scripts/, line);
});
