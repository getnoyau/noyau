// SPDX-License-Identifier: AGPL-3.0-only
// Plugin updates: what is announced, what installs itself once allowed, and what always waits for a person.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { stagePackage } from "../apps/server/plugins/package.js";
import { PluginService } from "../apps/server/plugins/service.js";
import { PluginUpdates } from "../apps/server/plugins/updates.js";
import { onTeardown, removeTempDir } from "../apps/server/test-support/teardown.js";

const HOUR_MS = 3_600_000;

async function bench(t, { source = { kind: "registry", id: "mailer" } } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-plugin-updates-"));
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const packageDir = path.join(dir, "package");
  await fs.mkdir(packageDir, { recursive: true });
  await fs.writeFile(path.join(packageDir, "server.js"), 'import { definePlugin } from "@getnoyau/plugin-sdk";\nexport default definePlugin({ actions: { ping: async () => "pong" } });\n');
  await fs.writeFile(path.join(packageDir, "package.json"), JSON.stringify({ type: "module" }));
  const catalogue = {}, reads = { count: 0, error: null };
  const publish = async (version, { permissions = ["notifications"], listed = permissions, noyau = ">=0.300.0" } = {}) => {
    await fs.writeFile(path.join(packageDir, "noyau-plugin.json"), JSON.stringify({ manifestVersion: 1, id: "mailer", name: "Mailer", version, author: { name: "Noyau" }, license: "MIT", noyau, permissions, server: "server.js", contributes: { actions: ["ping"] } }));
    const index = Buffer.from(JSON.stringify({ plugins: { mailer: { name: "Mailer", versions: [{ version, noyau, permissions: listed, source: { git: "https://github.com/getnoyau/mailer.git", commit: "a".repeat(40) } }] } } }));
    Object.assign(catalogue, { index, signature: crypto.sign(null, index, privateKey).toString("base64") });
  };
  await publish("1.0.0");
  const plugins = new PluginService({
    pluginsDir: path.join(dir, "none"), dataDir: dir, version: "0.343.0",
    registry: { publicKey, stage: (_source, to) => stagePackage({ kind: "folder", path: packageDir }, to), fetchIndex: async () => { reads.count += 1; if (reads.error) throw reads.error; return { ...catalogue }; } },
  });
  await plugins.load();
  const preview = await plugins.stage(source.kind === "folder" ? { kind: "folder", path: packageDir } : source);
  await plugins.confirm(preview.token, { accepted: ["notifications"] });
  reads.count = 0;
  const audits = [], notices = [], clock = { now: Date.now() }, rights = { check: true };
  const file = path.join(dir, "plugins", "updates.json");
  const create = () => new PluginUpdates({
    plugins, file, isAdmin: (id) => id === "alex", adminIds: () => ["alex"], run: (work) => work(), now: () => clock.now, isCheckAllowed: () => rights.check,
    audit: async (actorId, action, targetId, details) => { audits.push({ actorId, action, targetId, details }); },
    notify: async (profileId, entry) => { notices.push({ profileId, ...entry }); },
  }).load();
  const updates = await create();
  onTeardown(t, async () => { updates.stop(); plugins.stopAll(); await removeTempDir(dir); });
  const turnOn = async () => { await updates.setAutomatic("alex", true); await updates.installing; audits.length = 0; };
  const nextPass = async () => { clock.now += HOUR_MS + 1; await updates.pass(); };
  return { plugins, updates, publish, reads, audits, notices, clock, rights, create, turnOn, nextPass, version: () => plugins.state("mailer").version };
}

test("announced to an administrator, never installed while the setting is off", async (t) => {
  const { updates, plugins, publish, nextPass, reads, version, clock } = await bench(t);
  assert.deepEqual((await updates.view("alex")).updates, []);
  await publish("1.1.0");
  assert.deepEqual((await updates.view("alex")).updates, [], "the catalogue is read once an hour");
  assert.equal(reads.count, 1);
  await plugins.registryCatalog();
  assert.equal((await updates.view("alex")).updates.length, 1, "opening the catalogue refreshes the list too");
  reads.count = 1;
  await nextPass();
  const view = await updates.view("alex");
  assert.equal(view.automatic, false);
  assert.deepEqual(view.updates, [{ id: "mailer", name: "Mailer", version: "1.0.0", latest: "1.1.0", newPermissions: [] }]);
  assert.equal(version(), "1.0.0");
  assert.equal(reads.count, 2);
  await assert.rejects(updates.view("sam"), { statusCode: 403, code: "admin-only" });
  await assert.rejects(updates.setAutomatic("sam", true), { statusCode: 403 });
  await assert.rejects(updates.setAutomatic("alex", "yes"), { statusCode: 400 });
  assert.ok(Date.parse(view.checkedAt) <= clock.now);
});

test("turned on: the waiting version installs at once, is logged and told, and stays on after a restart", async (t) => {
  const { updates, plugins, publish, audits, notices, version, create } = await bench(t);
  await plugins.update("mailer", { enabled: false });
  await publish("1.1.0");
  await updates.setAutomatic("alex", true);
  await updates.installing;
  assert.equal(version(), "1.1.0");
  assert.equal(plugins.state("mailer").enabled, false, "an update does not turn a plugin back on");
  assert.deepEqual(updates.pending(), []);
  assert.deepEqual(audits.at(-1), { actorId: null, action: "plugin.install", targetId: "mailer", details: { version: "1.1.0", previous: "1.0.0", source: "registry", automatic: true } });
  assert.deepEqual(notices.map(({ profileId, level, title }) => ({ profileId, level, title })), [{ profileId: "alex", level: "info", title: "Mailer updated to 1.1.0" }]);
  assert.equal((await create()).isAutomatic(), true);
});

test("an update keeps the plugin's saved keys, and AI off where an administrator turned it off", async (t) => {
  const { plugins, publish, nextPass, turnOn, version } = await bench(t);
  const secrets = { apiKey: "sealed-value" };
  await plugins.store.set("mailer", { ...plugins.state("mailer"), secrets, aiOff: true });
  await turnOn();
  await publish("1.1.0");
  await nextPass();
  assert.equal(version(), "1.1.0");
  assert.deepEqual(plugins.state("mailer").secrets, secrets);
  assert.equal(plugins.state("mailer").aiOff, true);
});

test("a new permission waits for a person, who is asked once, even when the catalogue does not mention it", async (t) => {
  for (const listed of [["notifications", "todos:read"], ["notifications"]]) {
    const { updates, plugins, publish, notices, turnOn, nextPass, version } = await bench(t);
    await turnOn();
    await publish("1.1.0", { permissions: ["notifications", "todos:read"], listed });
    await nextPass();
    await nextPass();
    assert.equal(version(), "1.0.0");
    assert.deepEqual(plugins.granted("mailer"), ["notifications"]);
    assert.deepEqual(notices.map(({ level, title }) => [level, title]), [["action", "Mailer needs your OK to update"]]);
    assert.equal(plugins.staged.size, 0, "nothing left prepared");
    assert.equal(updates.pending().length, 1);
  }
});

test("left alone: a plugin at work, one installed from a folder, and a version this Noyau is too old for", async (t) => {
  const atWork = await bench(t);
  await atWork.turnOn();
  await atWork.publish("1.1.0");
  atWork.plugins.runtime.processes.set("mailer", { calls: new Map([["c1", {}]]), stop() {} });
  await atWork.nextPass();
  assert.equal(atWork.version(), "1.0.0");
  atWork.plugins.runtime.processes.delete("mailer");
  await atWork.nextPass();
  assert.equal(atWork.version(), "1.1.0");

  const fromFolder = await bench(t, { source: { kind: "folder" } });
  await fromFolder.turnOn();
  await fromFolder.publish("1.1.0");
  await fromFolder.nextPass();
  assert.equal(fromFolder.version(), "1.0.0");
  assert.equal(fromFolder.updates.pending().length, 1, "still announced");

  const tooNew = await bench(t);
  await tooNew.turnOn();
  await tooNew.publish("2.0.0", { noyau: ">=0.900.0" });
  await tooNew.nextPass();
  assert.equal(tooNew.version(), "1.0.0");
  assert.deepEqual(tooNew.updates.pending(), []);
});

test("catalogue away: the last list stays and it is tried again sooner; no read when version checks are off", async (t) => {
  const { updates, publish, nextPass, reads, clock, rights } = await bench(t);
  await publish("1.1.0");
  await nextPass();
  reads.error = new Error("Plugin catalog unavailable (502).");
  await nextPass();
  const view = await updates.view("alex");
  assert.equal(view.error, "Plugin catalog unavailable (502).");
  assert.equal(view.updates.length, 1);
  reads.error = null;
  clock.now += 11 * 60_000;
  assert.equal((await updates.view("alex")).error, null);
  const before = reads.count;
  rights.check = false;
  await nextPass();
  assert.equal(reads.count, before);
});
