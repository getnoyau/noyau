// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRunTmpDir, GATE_TMP_PREFIX, removeDeadRunTmpDirs, removeRunTmpDir, SUITES_TMP_PREFIX } from "./suites-tmp.mjs";

const onLinux = { skip: process.platform !== "linux" && "reads /proc, like the CI machine it runs on" };
const MODULE_URL = new URL("./suites-tmp.mjs", import.meta.url).href;

function tmpRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nytmp-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test("only the named folders of dead runs are swept", onLinux, (t) => {
  const root = tmpRoot(t);
  const make = (prefix) => spawnSync(process.execPath, ["--input-type=module", "-e", `import { createRunTmpDir } from ${JSON.stringify(MODULE_URL)}; process.stdout.write(createRunTmpDir(${JSON.stringify(prefix)}, ${JSON.stringify(root)}));`], { encoding: "utf8" }).stdout;
  const dead = [make(SUITES_TMP_PREFIX), make(GATE_TMP_PREFIX)];
  const alive = createRunTmpDir(SUITES_TMP_PREFIX, root);
  const reusedPid = createRunTmpDir(GATE_TMP_PREFIX, root);
  fs.writeFileSync(path.join(reusedPid, ".noyau-run-owner"), `${process.pid} 1`);
  const kept = ["playwright_firefoxdev_profile-a", "noyau-suites-notes", "noyau-suites-0123456789", "noyau-gate-00000000"].map((name) => path.join(root, name));
  for (const folder of kept) fs.mkdirSync(folder);
  const target = path.join(root, "target");
  fs.cpSync(dead[0], target, { recursive: true });
  const link = path.join(root, "noyau-suites-11111111");
  fs.symlinkSync(target, link);
  assert.deepEqual(removeDeadRunTmpDirs(root).sort(), [...dead, reusedPid].sort());
  for (const folder of [alive, target, link, ...kept]) assert.ok(fs.existsSync(folder), folder);
  assert.match(removeRunTmpDir(kept[0]), /not a run's temp folder/);
  assert.ok(fs.existsSync(kept[0]));
});
