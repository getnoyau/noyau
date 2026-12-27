// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { attachmentRisk, classifyDataEntry, selection } from "./catalogue.js";

const server = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("every data folder path written by the server has a backup category", async () => {
  const unknown = new Set();
  for (const entry of await fs.readdir(server, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.m?js$/.test(entry.name) || /\.test\.|node_modules/.test(path.join(entry.parentPath, entry.name))) continue;
    const source = await fs.readFile(path.join(entry.parentPath, entry.name), "utf8");
    for (const [, name] of source.matchAll(/join\((?:this\.|config\.)?(?:dataDir|DATA_DIR), *["`]([^"`$/]+)/g)) {
      // Templates cut before their variable part: "key-rotation-", "team-yields-", ".doctor-".
      // "Local State" is Chrome's own file, in a browser profile.
      if (name !== "Local State" && !classifyDataEntry(name)) unknown.add(name);
    }
  }
  assert.deepEqual([...unknown], [], "add them to DATA in backup/catalogue.js");
});

test("secrets need encryption, and attachment names decide what may be kept", () => {
  assert.equal(classifyDataEntry("sessions.json"), "core");
  assert.equal(classifyDataEntry("vault"), "secrets");
  assert.equal(classifyDataEntry("backup"), "never");
  assert.equal(selection({}, false).has("secrets"), false);
  assert.equal(selection({ option: "custom", custom: { core: false } }, true).has("core"), true);
  assert.equal(attachmentRisk("mon mdp.png", 10), "secret");
  assert.equal(attachmentRisk("wallet.png", 10), "sensitive");
  assert.equal(attachmentRisk("data.csv", 100), "sensitive");
  assert.equal(attachmentRisk("data.csv", 100_000), null);
});
