// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createFolderAccess, folderAccess, preflight } from "./platform/protected-folders.js";
import { createMacPermissions } from "./mac-permissions.js";
import { pathSize } from "./disk-usage.js";
import { collect } from "./backup/run.js";
import { ProjectLogoService } from "./project-logo.js";
import { ProjectSetupService } from "./project-setup.js";
import { ObsidianSync } from "./obsidian-sync.js";
import { diskScanCommand } from "./platform/darwin.js";

const PROTECTED = ["Desktop", "Documents", "Downloads", "Library/Containers", "Library/Group Containers"];

// A Mac where the answers are the test's: nothing asked yet, unless said.
const mac = (home, granted = []) => createFolderAccess({ platform: "darwin", home, probe: async (services) => services.map((service) => (granted.includes(service) ? "granted" : "not-asked")) });

async function house(t) {
  const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-protected-")));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  for (const folder of [...PROTECTED, "projects/open"]) {
    await fs.mkdir(path.join(home, folder, "work"), { recursive: true });
    await fs.writeFile(path.join(home, folder, "work", "file.txt"), "1234567890");
  }
  return home;
}

test("only the folders macOS guards are held, until it allows them", async (t) => {
  const home = await house(t);
  const access = mac(home, ["SystemPolicyDocumentsFolder"]);
  assert.equal(access.isHeld(path.join(home, "Desktop")), false, "nothing is held before macOS was asked");
  await access.refresh();
  assert.equal(access.isHeld(path.join(home, "documents/work")), false, "allowed, whatever the case of the name");
  assert.equal(access.isHeld(path.join(home, "Desktop/work")), true);
  assert.equal(access.isHeld(path.join(home, "Desktop2")), false);
  assert.equal(access.isHeld(path.join(home, "Library/Application Support/Noyau")), false);
  assert.equal(access.isHeld("/Volumes/nas/notes"), true);
  const all = mac(home, ["SystemPolicyAllFiles"]);
  await all.refresh();
  assert.equal(all.isHeld(path.join(home, "Desktop")), false);
  const linux = createFolderAccess({ platform: "linux", home });
  assert.equal(linux.isHeld(path.join(home, "Desktop")), false);
  const broken = createFolderAccess({ platform: "darwin", home, probe: async () => { throw new Error("no osascript"); } });
  await broken.refresh();
  assert.equal(broken.state("downloads"), "unknown");
  assert.equal(broken.isHeld(path.join(home, "Downloads")), false, "a state that cannot be read changes nothing");
  assert.deepEqual(broken.heldNames(), []);
});

test("Noyau's own scans do not enter Desktop, Documents, Downloads or other apps' data without access", async (t) => {
  const home = await house(t);
  const real = { ...folderAccess };
  Object.assign(folderAccess, mac(home));
  await folderAccess.refresh();
  const entered = [];
  const readdir = fs.readdir;
  t.mock.method(fs, "readdir", (folder, ...rest) => { entered.push(String(folder)); return readdir(folder, ...rest); });
  t.after(() => Object.assign(folderAccess, real));

  assert.equal(await pathSize(home), 10, "only the open project is measured");
  const projects = PROTECTED.map((folder, index) => ({ id: `p${index}`, root: path.join(home, folder, "work") }));
  const found = await collect({ dataDir: path.join(home, "data"), home: path.join(home, "elsewhere"), projects });
  assert.deepEqual(found.errors.map((error) => error.reason), PROTECTED.map(() => "folderNotAllowed"));
  const logos = new ProjectLogoService();
  for (const project of projects) assert.equal(await logos.find(project.root), null);
  const setup = new ProjectSetupService({ projects: { all: () => Object.fromEntries(projects.map((project) => [project.id, { rootPath: project.root }])) }, featureStore: { get: () => null }, scripts: null });
  setup.load = async () => assert.fail("a project in a held folder was read");
  assert.deepEqual(await setup.autoPullTargets(), []);
  assert.deepEqual(diskScanCommand(folderAccess.heldNames())[1].filter((value, index, list) => list[index - 1] === "-I"), ["Desktop", "Documents", "Downloads", "Volumes", "Containers", "Group Containers"]);

  const guarded = PROTECTED.map((folder) => path.join(home, folder));
  assert.deepEqual(entered.filter((folder) => guarded.some((root) => folder === root || folder.startsWith(`${root}/`))), []);
});

test("a backup keeps a folder whose permission cannot be read, and takes one up as soon as it is allowed", async (t) => {
  const home = await house(t);
  const real = { ...folderAccess };
  t.after(() => Object.assign(folderAccess, real));
  const projects = [{ id: "p", root: path.join(home, "Documents/work") }];
  const reasons = async () => (await collect({ dataDir: path.join(home, "data"), home: path.join(home, "elsewhere"), projects })).errors.map((error) => error.reason);
  Object.assign(folderAccess, createFolderAccess({ platform: "darwin", home, probe: async () => { throw new Error("timed out"); } }));
  await folderAccess.refresh();
  assert.deepEqual(await reasons(), []);
  const granted = [];
  Object.assign(folderAccess, mac(home, granted));
  await folderAccess.refresh();
  assert.deepEqual(await reasons(), ["folderNotAllowed"]);
  granted.push("SystemPolicyDocumentsFolder");
  assert.deepEqual(await reasons(), [], "allowed since the last look, without a restart");
});

test("a vault that cannot be read says so on the vault", async (t) => {
  const home = await house(t);
  const real = { ...folderAccess };
  t.after(() => Object.assign(folderAccess, real));
  Object.assign(folderAccess, mac(home));
  await folderAccess.refresh();
  const patches = [];
  const vaults = Object.assign(Object.create(ObsidianSync.prototype), { link: () => ({ mode: "server", path: path.join(home, "Documents/work") }), isAdmin: () => true, exclusive: (_id, work) => work(), patchLink: async (_profile, _id, patch) => { patches.push(patch); }, now: () => 5 });
  await assert.rejects(vaults.sync("owner", "v"), /has not allowed Noyau/);
  assert.match(patches[0].lastError, /has not allowed Noyau/);
});

test("the page says what each folder is for, asks on a click only, and remembers what was taken away", async (t) => {
  const home = await house(t);
  const granted = ["SystemPolicyDocumentsFolder"];
  const listed = [];
  const page = createMacPermissions({ dataDir: home, home, platform: "darwin", env: {}, access: mac(home, granted), paths: () => [path.join(home, "Documents/work"), path.join(home, "Desktop/work")], list: async (folder) => { listed.push(folder); }, run: async () => ({}) });
  let view = await page.view();
  assert.equal(view.name, "node");
  assert.deepEqual(view.items.map((item) => [item.id, item.state, item.isNeeded, item.isLost]), [["desktop", "not-asked", true, false], ["documents", "granted", true, false], ["downloads", "not-asked", false, false]]);
  assert.deepEqual(listed, [], "looking never asks");
  assert.equal(page.ask("desktop"), true);
  assert.equal(page.ask("../.ssh"), false);
  assert.deepEqual(listed, [path.join(home, "Desktop")]);
  granted.length = 0;
  view = await page.view();
  assert.deepEqual(view.items.map((item) => item.isLost), [false, true, false]);
  assert.deepEqual(await createMacPermissions({ dataDir: home, platform: "linux", paths: () => [] }).view(), { isAvailable: false });
});

test("asking macOS what is allowed answers without a window", { skip: process.platform !== "darwin" && "needs a Mac" }, async () => {
  const states = await preflight(["SystemPolicyDesktopFolder", "SystemPolicyAllFiles"]);
  assert.equal(states.length, 2);
  for (const state of states) assert.match(state, /^(granted|denied|not-asked|unknown)$/);
});
