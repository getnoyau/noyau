// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { agentPlist, appPaths, infoPlist, install, installedBuild, isInstalled, sourceHash } from "./app.js";

const temporaryHome = () => fs.mkdtemp(path.join(os.tmpdir(), "nsh-"));
function recorder() {
  const calls = [];
  return { calls, run: async (command, args) => { calls.push([path.basename(command), ...args]); return { stdout: "" }; } };
}
const fakeBuild = (hash) => async (folder, { id }) => {
  await fs.mkdir(path.join(folder, "Contents/MacOS"), { recursive: true });
  await fs.writeFile(path.join(folder, "Contents/MacOS/NoyauScreenHelper"), "binary");
  await fs.writeFile(path.join(folder, "Contents/Info.plist"), infoPlist(id, hash));
};

test("install puts the app and its launchd agent in place, and keeps an app built from the same source", async () => {
  const home = await temporaryHome();
  const { calls, run } = recorder();
  assert.equal(isInstalled({ home }), false);
  assert.deepEqual(await install({ home, run, build: fakeBuild(sourceHash()) }), { isRebuilt: true });
  const paths = appPaths({ home });
  assert.equal(isInstalled({ home }), true);
  assert.equal(installedBuild({ home }), sourceHash());
  assert.equal((await fs.stat(paths.directory)).mode & 0o777, 0o700);
  const plist = await fs.readFile(paths.plist, "utf8");
  assert.equal(plist, agentPlist(paths));
  assert.doesNotMatch(plist, /RunAtLoad|KeepAlive|EnvironmentVariables/);
  assert.ok(calls.some(([command, verb]) => command === "launchctl" && verb === "bootstrap"));
  // Building again would lose the grants of an ad hoc app.
  assert.deepEqual(await install({ home, run, build: () => assert.fail("must not build") }), { isRebuilt: false });
  assert.deepEqual((await fs.readdir(path.join(home, "Applications"))), ["Noyau Screen Helper.app"]);
});
