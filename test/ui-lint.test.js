// SPDX-License-Identifier: AGPL-3.0-only
// The style and interface-text ratchets: a new hardcoded color, px spacing or untranslated string fails here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

for (const script of ["lint:css", "lint:text"]) {
  test(`npm run ${script} finds no new violation`, () => {
    const result = spawnSync("npm", ["run", "--silent", script], { encoding: "utf8" });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  });
}
