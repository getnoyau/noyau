// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createFolderAccess, folderAccess } from "./platform/protected-folders.js";
import { collect } from "./backup/run.js";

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
