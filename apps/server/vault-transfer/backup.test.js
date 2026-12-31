// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { VaultService } from "../vault.js";
import { VaultBackup, notExported } from "./backup.js";
import { recordsFromBitwarden } from "./bitwarden.js";

const PASSWORD = "made-up-password";
const FILE_PASSWORD = "made-up-file-password";

async function setup(t) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "vault-backup-"));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const clock = { now: Date.parse("2026-01-01T00:00:00Z") };
  const vault = new VaultService({ dataDir, now: () => clock.now, kdf: { N: 2 ** 10, r: 8, p: 1 } });
  const vaults = [];
  for (const [projectId, name] of [["a", "Atlas"], ["b", "Borealis"]]) {
    const { token } = await vault.setup(projectId, PASSWORD);
    vaults.push({ scope: projectId, projectId, name, token });
  }
  const save = async (scope, input) => { clock.now += 1000; return vault.save(scope, vaults.find((item) => item.scope === scope).token, input); };
  const audited = [];
  const backup = new VaultBackup({ vault, now: () => clock.now, audit: async (event) => audited.push(event) });
  const names = async (result) => (await recordsFromBitwarden(JSON.parse(Buffer.from(result.data, "base64")), FILE_PASSWORD)).records.map((record) => `${record.folder}/${record.name}`).sort();
  return { vault, vaults, backup, save, names, audited };
}

test("one file for every project, noted only once the browser has it, then only what changed", async (t) => {
  const { vault, vaults, backup, save, names, audited } = await setup(t);
  const stripe = await save("a", { service: "Stripe", values: { password: "made-up-1" }, files: [{ name: "key.p8", mime: "text/plain", data: "eA==" }] });
  await save("b", { service: "GitHub", values: { password: "made-up-2" } });
  await vault.request("b", { service: "Asked", names: ["password"] });
  assert.deepEqual(await backup.pendingCount(vaults), { count: 2 });

  const first = await backup.export(vaults, { profileId: "me", mode: "new", password: FILE_PASSWORD });
  assert.deepEqual(await names(first), ["Noyau/Atlas/Stripe", "Noyau/Borealis/GitHub"]);
  assert.deepEqual(await backup.pendingCount(vaults), { count: 2 }, "not noted before the browser has the file");
  await backup.done("me", first.exportId);
  assert.deepEqual(await backup.pendingCount(vaults), { count: 0 });
  assert.equal(audited.length, 2);
  await assert.rejects(backup.done("me", first.exportId), /export again/);

  await save("a", { id: stripe.id, service: "Stripe", values: { password: "made-up-3" } });
  await save("a", { service: "Mailer", values: { password: "made-up-4" } });
  await vault.request("b", { service: "GitHub", names: ["token"] });
  assert.equal(notExported(await vault.read("b")).length, 0, "asking for another secret changes no key");
  const plan = await backup.plan(vaults, "new");
  assert.deepEqual(plan.projects, [{ name: "Atlas", count: 2, doubled: ["Stripe"], files: ["Stripe: key.p8"], unreadable: [] }]);
  assert.deepEqual((await backup.plan(vaults, "all")).projects.map((project) => project.doubled), [["Stripe"], ["GitHub"]]);
});

test("a vault without its own page token is named and left out, and another profile cannot confirm", async (t) => {
  const { vaults, backup, save, names } = await setup(t);
  await save("a", { service: "Stripe", values: { password: "made-up-1" } });
  await save("b", { service: "GitHub", values: { password: "made-up-2" } });
  const borrowed = [vaults[0], { ...vaults[1], token: vaults[0].token }];
  assert.deepEqual((await backup.plan(borrowed, "new")).locked, ["Borealis"]);
  const result = await backup.export(borrowed, { profileId: "me", mode: "new", password: FILE_PASSWORD });
  assert.deepEqual(await names(result), ["Noyau/Atlas/Stripe"]);
  await assert.rejects(backup.done("someone-else", result.exportId), /export again/);
  await assert.rejects(backup.export(vaults, { profileId: "me", mode: "new", password: "short" }), /too short/);
});
