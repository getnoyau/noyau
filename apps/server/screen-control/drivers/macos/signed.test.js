// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { appPaths, infoPlist, install, installedBuild, sourceHash } from "./app.js";
import { requirement, SIGNED_BUNDLE_ID } from "./signed.js";

const NAME = "Noyau Screen Helper.app";
const TEAM = "ABCDE12345";

async function makeApp(folder, hash) {
  await fs.mkdir(path.join(folder, "Contents/MacOS"), { recursive: true });
  await fs.writeFile(path.join(folder, "Contents/MacOS/NoyauScreenHelper"), `binary ${hash}`);
  await fs.writeFile(path.join(folder, "Contents/Info.plist"), infoPlist(SIGNED_BUNDLE_ID, hash));
}
// ditto and codesign stand in: what is under test is what install does with their answers.
const runner = ({ hash = sourceHash(), isSigned = true, extra = false, calls = [] } = {}) => async (command, args) => {
  calls.push([path.basename(command), ...args]);
  if (command === "/usr/bin/ditto") {
    await makeApp(path.join(args[3], NAME), hash);
    if (extra) await fs.writeFile(path.join(args[3], "extra"), "x");
  }
  if (command === "/usr/bin/codesign" && args[0] === "--verify" && !isSigned) throw new Error("test-requirement: code failed to satisfy specified code requirement(s)");
  return { stdout: "" };
};
// The release's download stands in: there, or not.
async function setup(t, { teamId = TEAM } = {}) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "nsh-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const archive = path.join(home, "helper.zip");
  await fs.writeFile(archive, "the archive");
  const release = { teamId, cached: () => (fsSync.existsSync(archive) ? archive : null), fetch: async () => (fsSync.existsSync(archive) ? archive : null) };
  return { home, release, archive };
}
const noBuild = () => assert.fail("must not build");
const resets = (calls) => calls.filter(([command]) => command === "tccutil").map(([, , grant]) => grant);
const ALL = ["ScreenCapture", "Accessibility", "ListenEvent"];

test("the signed download is installed once its signature is checked, and a signed update keeps the permissions", async (t) => {
  const { home, release, archive } = await setup(t);
  const calls = [];
  assert.deepEqual(await install({ home, release, run: runner({ calls }), build: noBuild }), { isRebuilt: true, isSigned: true });
  assert.equal(installedBuild({ home }), sourceHash());
  const verify = calls.find(([command, verb]) => command === "codesign" && verb === "--verify");
  assert.ok(verify.includes("--check-notarization"));
  assert.ok(verify.includes(`-R=${requirement({ teamId: TEAM, bundleId: SIGNED_BUNDLE_ID })}`));
  assert.deepEqual(resets(calls), ALL, "entries of an earlier install are cleared once");
  await fs.writeFile(appPaths({ home }).infoPlist, infoPlist(SIGNED_BUNDLE_ID, "older"));
  await fs.writeFile(archive, "the archive");
  calls.length = 0;
  assert.deepEqual(await install({ home, release, run: runner({ calls }), build: noBuild }), { isRebuilt: true, isSigned: true });
  assert.deepEqual(resets(calls), [], "an update takes no permission back");
});

test("anything that does not match is refused, the download is dropped and nothing is installed", async (t) => {
  for (const [name, run] of [["signature", runner({ isSigned: false })], ["another version", runner({ hash: "older" })], ["more than the app", runner({ extra: true })]]) {
    const { home, release, archive } = await setup(t);
    await assert.rejects(install({ home, release, run, build: noBuild }), { code: "signed-refused", publicCode: "screen-helper-signed-refused" }, name);
    assert.equal(fsSync.existsSync(appPaths({ home }).app), false, name);
    assert.equal(fsSync.existsSync(archive), false, name);
    assert.deepEqual(await fs.readdir(path.join(home, "Applications")).catch(() => []), [], name);
  }
});

test("a download signed from the public tree, licence line in the file, is taken by a checkout without it", async (t) => {
  const line = "// SPDX-License-Identifier: AGPL-3.0-only\n";
  const source = fsSync.readFileSync(new URL("./helper.swift", import.meta.url), "utf8");
  const hash = crypto.createHash("sha256").update(source.startsWith(line) ? source : line + source).digest("hex").slice(0, 12);
  const { home, release } = await setup(t);
  assert.deepEqual(await install({ home, release, run: runner({ hash }), build: noBuild }), { isRebuilt: true, isSigned: true });
});
