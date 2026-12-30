// SPDX-License-Identifier: AGPL-3.0-only
// With the real launchctl, on request only (NOYAU_REAL_LAUNCHD=1, macOS): a label and a program of its own, in a temporary
// folder. Never the label of Noyau: the server of this computer must not notice.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as launchd from "./service-launchd.js";

const label = `dev.noyau.test-reinstall-${process.pid}`;
const isAsked = process.platform === "darwin" && process.env.NOYAU_REAL_LAUNCHD === "1";
const launchctl = (...args) => promisify(execFile)("/bin/launchctl", args);
const PROGRAM = `import fs from "node:fs";
const { ADDED, NOYAU_DATA_DIR } = process.env;
fs.writeFileSync("seen.tmp", JSON.stringify({ ADDED, NOYAU_DATA_DIR, pid: process.pid, options: process.execArgv }));
fs.renameSync("seen.tmp", "seen.json");
setTimeout(() => {}, 60_000);
`;

test("a reinstall really starts the job again with what the person added", { skip: !isAsked && "NOYAU_REAL_LAUNCHD=1 on macOS" }, async (t) => {
  assert.notEqual(label, launchd.LABEL);
  const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-launchd-")));
  t.after(async () => {
    await launchctl("bootout", `gui/${os.userInfo().uid}/${label}`).catch(() => {});
    await fs.rm(home, { recursive: true, force: true });
  });
  const appDir = path.join(home, "app");
  await fs.mkdir(path.join(appDir, "server"), { recursive: true });
  await fs.writeFile(path.join(appDir, "package.json"), '{"type":"module"}');
  await fs.writeFile(path.join(appDir, "server/index.js"), PROGRAM);
  const install = () => launchd.install({ appDir, dataDir: path.join(home, "data") }, { home, label });
  const seen = async (oldPid) => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const result = await fs.readFile(path.join(appDir, "seen.json"), "utf8").then(JSON.parse, () => null);
      if (result && result.pid !== oldPid) return result;
      await new Promise((resolve) => { setTimeout(resolve, 100); });
    }
    throw new Error("The job did not start.");
  };

  const { file } = await install();
  assert.equal(path.basename(file), `${label}.plist`);
  const first = await seen(0);
  assert.equal(first.ADDED, undefined);
  const text = await fs.readFile(file, "utf8");
  await fs.writeFile(file, text.replace("    <key>PATH</key>", "    <key>ADDED</key><string>a &amp; b</string>\n    <key>PATH</key>").replace("<string>server/index.js", "<string>--max-old-space-size=256</string><string>server/index.js"));
  // Something to update, so that the file is really written: Noyau's own key is gone.
  await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace("  <key>AbandonProcessGroup</key><true/>\n", ""));
  const { kept, copy } = await install();
  const second = await seen(first.pid);
  assert.equal(second.ADDED, "a & b");
  assert.equal(second.NOYAU_DATA_DIR, path.join(home, "data"));
  assert.ok(second.options.includes("--max-old-space-size=256"));
  assert.ok(copy && kept.includes("ADDED"));
  await promisify(execFile)("/usr/bin/plutil", ["-lint", file]);
});
