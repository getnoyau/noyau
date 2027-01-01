import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { optedInFiles } from "./typecheck.mjs";

test("typecheck: a file stays checked once the public export has put its license line on top", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-typecheck-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "scripts"));
  const license = "// SPDX-License-Identifier: AGPL-3.0-only\n";
  for (const [name, text] of Object.entries({ "plain.mjs": "// @ts-check\n", "public.mjs": `${license}// @ts-check\n`, "tool.mjs": `#!/usr/bin/env node\n${license}// @ts-check\n`, "other.mjs": license })) fs.writeFileSync(path.join(root, "scripts", name), text);
  assert.deepEqual(optedInFiles(root), ["scripts/plain.mjs", "scripts/public.mjs", "scripts/tool.mjs"]);
});
