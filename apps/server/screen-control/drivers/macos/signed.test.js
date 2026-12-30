// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { appPaths, infoPlist, install, installedBuild, sourceHash, status } from "./app.js";
import { ASSET, checkSignature, releaseSource, requirement, SIGNED_BUNDLE_ID, SIGNER_TEAM } from "./signed.js";

const execFileAsync = promisify(execFile);
const NAME = "Noyau Screen Helper.app";
const TEAM = "ABCDE12345";

async function makeApp(folder, hash) {
  await fs.mkdir(path.join(folder, "Contents/MacOS"), { recursive: true });
  await fs.writeFile(path.join(folder, "Contents/MacOS/NoyauScreenHelper"), `binary ${hash}`);
  await fs.writeFile(path.join(folder, "Contents/Info.plist"), infoPlist(SIGNED_BUNDLE_ID, hash));
}
const localBuild = async (folder) => makeApp(folder, sourceHash());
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
const none = { teamId: TEAM, cached: () => null, fetch: async () => null };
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

test("without a download the helper is built here, and the test identity always is", async (t) => {
  const bare = await setup(t);
  assert.deepEqual(await install({ home: bare.home, release: none, run: runner(), build: localBuild }), { isRebuilt: true });
  const other = await setup(t);
  assert.deepEqual(await install({ home: other.home, isTest: true, release: other.release, run: runner({ isSigned: false }), build: localBuild }), { isRebuilt: true });
});

test("a signed helper is never replaced by a local build", async (t) => {
  const { home, release } = await setup(t);
  await install({ home, release, run: runner(), build: noBuild });
  await fs.writeFile(appPaths({ home }).infoPlist, infoPlist(SIGNED_BUNDLE_ID, "older"));
  await assert.rejects(install({ home, release: none, run: runner(), build: noBuild }), { publicCode: "screen-helper-no-signed-build" });
  assert.equal(installedBuild({ home }), "older");
});

test("the same source built here: the signed build is offered, installed only when asked, and asks the permissions once", async (t) => {
  const { home, release, archive } = await setup(t);
  await install({ home, release: none, run: runner(), build: localBuild });
  const connect = async () => ({ client: { request: async () => ({ result: { accessibility: true, screen: true, input: true } }), close() {} } });
  const ask = async (files, run = runner()) => (await status({ home, release: files, run, connect })).signedOffer;
  assert.equal(await ask(none), undefined);
  assert.equal(await ask(release, runner({ isSigned: false })), undefined, "a build that would be refused is not offered");
  await fs.utimes(archive, new Date(), new Date(Date.now() + 5000));
  assert.equal(await ask(release), true);
  const calls = [];
  assert.deepEqual(await install({ home, release, run: runner({ calls }), build: noBuild }), { isRebuilt: false });
  assert.equal(calls.some(([command]) => command === "ditto" || command === "tccutil"), false, "nothing moves by itself");
  assert.deepEqual(await install({ home, release, toSigned: true, run: runner({ calls }), build: noBuild }), { isRebuilt: true, isSigned: true });
  assert.deepEqual(resets(calls), ALL);
  assert.equal(await ask(release), undefined, "offered once");
  assert.equal((await status({ home, release, run: runner(), connect })).signed, true);
  calls.length = 0;
  assert.deepEqual(await install({ home, release, toSigned: true, run: runner({ calls }), build: noBuild }), { isRebuilt: false });
  assert.deepEqual(resets(calls), []);
});

test("asked for a signed build that is not there, nothing changes", async (t) => {
  const { home } = await setup(t);
  await install({ home, release: none, run: runner(), build: localBuild });
  await assert.rejects(install({ home, release: none, toSigned: true, run: runner(), build: noBuild }), { publicCode: "screen-helper-no-signed-build" });
  assert.equal(installedBuild({ home }), sourceHash());
});

test("the download is the one of this version's release, fetched once, and a missing one is not asked at every look", async (t) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "nsh-"));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const asked = [];
  let isThere = false;
  let time = 0;
  const source = releaseSource({ version: "9.8.7", repo: "acme/noyau", now: () => time, fetchImpl: async (url) => { asked.push(url); return isThere ? new Response("zip bytes") : new Response("", { status: 404 }); } });
  assert.equal(source.teamId, SIGNER_TEAM);
  assert.equal(await source.fetch(folder), null);
  assert.equal(await source.fetch(folder), null);
  assert.deepEqual(asked, [`https://github.com/acme/noyau/releases/download/v9.8.7/${ASSET}`]);
  isThere = true;
  time += 7 * 3_600_000;
  const file = await source.fetch(folder);
  assert.equal(await fs.readFile(file, "utf8"), "zip bytes");
  assert.equal(await source.fetch(folder), file);
  assert.equal(source.cached(folder), file);
  assert.equal(asked.length, 2);
});

// The real codesign: what anyone can sign on their own Mac is not what a release ships.
test("apps signed ad hoc are refused by the real check, with the right bundle id too", { skip: process.platform !== "darwin" && "needs a Mac with codesign" }, async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "nsh-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const app = path.join(root, NAME);
  await makeApp(app, sourceHash());
  await fs.copyFile("/usr/bin/true", path.join(app, "Contents/MacOS/NoyauScreenHelper"));
  await execFileAsync("/usr/bin/codesign", ["--force", "--sign", "-", "--identifier", SIGNED_BUNDLE_ID, app]);
  await execFileAsync("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]);
  // The requirement itself is well formed, so the refusal below is about the signature.
  await execFileAsync("/usr/bin/csreq", [`-r=${requirement({ teamId: TEAM, bundleId: SIGNED_BUNDLE_ID })}`, "-t"]);
  await assert.rejects(checkSignature(app, { teamId: TEAM }, execFileAsync), /satisfy|requirement/);
});

test("a download signed from the public tree, licence line in the file, is taken by a checkout without it", async (t) => {
  const line = "// SPDX-License-Identifier: AGPL-3.0-only\n";
  const source = fsSync.readFileSync(new URL("./helper.swift", import.meta.url), "utf8");
  const hash = crypto.createHash("sha256").update(source.startsWith(line) ? source : line + source).digest("hex").slice(0, 12);
  const { home, release } = await setup(t);
  assert.deepEqual(await install({ home, release, run: runner({ hash }), build: noBuild }), { isRebuilt: true, isSigned: true });
});
