// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PluginService } from "../apps/server/plugins/service.js";
import { PluginStorage } from "../apps/server/plugins/storage.js";
import { redirectTarget } from "../apps/server/plugins/routes.js";
import { permissionInfo } from "../packages/shared/plugin-manifest.js";
import { testPlugin } from "../packages/plugin-sdk/index.js";
// Built at run time so the public export scan does not mistake these fake keys for real ones.
const PEM_BEGIN = ["-----BEGIN", "PRIVATE KEY-----"].join(" ");
const PEM_END = ["-----END", "PRIVATE KEY-----"].join(" ");

const repoPlugins = path.resolve(import.meta.dirname, "..", "plugins");
const example = path.resolve(import.meta.dirname, "..", "examples", "plugins", "hello");
const temps = [];
const tempDir = async (prefix) => { const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix)); temps.push(dir); return dir; };
test.after(() => Promise.all(temps.map((dir) => fs.rm(dir, { recursive: true, force: true }))));

const KEY = `${PEM_BEGIN}\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC-unique-marker\n${PEM_END}`;

async function service(granted) {
  const dataDir = await tempDir("noyau-account-secrets-");
  const src = await tempDir("noyau-account-secrets-src-");
  await fs.cp(example, src, { recursive: true });
  const svc = new PluginService({ pluginsDir: repoPlugins, dataDir, version: "0.229.1", legacyModules: () => ({}), adminIds: () => ["alex"] });
  await svc.load();
  const preview = await svc.stage({ kind: "folder", path: src });
  await svc.confirm(preview.token, { accepted: [] });
  await svc.store.set("hello", { ...svc.state("hello"), granted });
  return { svc, dataDir };
}

async function filesUnder(dir) {
  const out = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true, recursive: true })) if (entry.isFile()) out.push(path.join(entry.parentPath ?? entry.path, entry.name));
  return out;
}

test("account secrets: sealed on disk, per account, outside the plugin's storage", async () => {
  const { svc, dataDir } = await service(["secrets:account"]);
  try {
    const call = (profileId, method, params) => svc.hostCall(method, params, { pluginId: "hello", profileId });
    assert.equal(await call("lea", "accountSecrets.get", { name: "bank.key" }), null);
    await call("lea", "accountSecrets.set", { name: "bank.key", value: KEY });
    assert.equal(await call("lea", "accountSecrets.get", { name: "bank.key" }), KEY);
    assert.equal(await call("sam", "accountSecrets.get", { name: "bank.key" }), null);
    assert.equal(await call("lea", "storage.get", { key: "bank.key" }), null);
    assert.deepEqual(await call("lea", "storage.list", {}), []);
    // Nothing Noyau wrote holds the key in clear.
    for (const file of await filesUnder(dataDir)) assert.ok(!(await fs.readFile(file, "utf8")).includes("unique-marker"), file);
    await call("lea", "accountSecrets.delete", { name: "bank.key" });
    assert.equal(await call("lea", "accountSecrets.get", { name: "bank.key" }), null);

    await assert.rejects(call("lea", "accountSecrets.set", { name: "../x", value: "v" }), /Invalid secret name/);
    await assert.rejects(call("lea", "accountSecrets.set", { name: "big", value: "x".repeat(16_001) }), /Invalid secret/);
    await assert.rejects(call(null, "accountSecrets.get", { name: "bank.key" }), /background task/);
    for (let index = 0; index < 20; index++) await call("lea", "accountSecrets.set", { name: `k${index}`, value: "v" });
    await assert.rejects(call("lea", "accountSecrets.set", { name: "k20", value: "v" }), { statusCode: 413 });
    await call("lea", "accountSecrets.set", { name: "k3", value: "w" });
    // Uninstalled: no account keeps a sealed secret, in the data kept or in the trash.
    await call("sam", "accountSecrets.set", { name: "t", value: "unique-marker" });
    await call("sam", "storage.set", { key: "kept", value: 1 });
    await svc.uninstall("hello", { purge: false });
    const left = await filesUnder(dataDir);
    assert.ok(!left.some((file) => file.endsWith("secrets.json")), left.join("\n"));
    assert.ok(left.some((file) => file.endsWith("storage.json")));
  } finally { svc.stopAll(); }
});

test("account secrets need their permission", async () => {
  const { svc } = await service([]);
  try {
    await assert.rejects(svc.hostCall("accountSecrets.get", { name: "a" }, { pluginId: "hello", profileId: "lea" }), { statusCode: 403 });
    assert.equal(permissionInfo("secrets:account").risk, "high");
  } finally { svc.stopAll(); }
});

test("route redirect: only to a view the plugin declares, address built by Noyau", () => {
  const svc = { entry: (id) => id === "budget" ? { manifest: { contributes: { views: [{ id: "finances" }] } } } : null };
  assert.equal(redirectTarget(svc, "budget", { status: 303, redirect: { view: "finances" } }), "/?view=plugin%3Abudget%2Ffinances");
  assert.equal(redirectTarget(svc, "budget", { redirect: { view: "https://evil.example" } }), null);
  assert.equal(redirectTarget(svc, "budget", { redirect: "https://evil.example" }), null);
  assert.equal(redirectTarget(svc, "budget", { redirect: { view: "other" } }), null);
  assert.equal(redirectTarget(svc, "ghost", { redirect: { view: "finances" } }), null);
  assert.equal(redirectTarget(svc, "budget", { status: 200, body: { redirect: { view: "finances" } } }), null);
});

test("testPlugin: account secrets per account, permission checked", async () => {
  const definition = { routes: { "POST /k": async ({ body }, ctx) => { await ctx.accountSecrets.set("k", body.v); return ctx.accountSecrets.get("k"); }, "GET /k": (_request, ctx) => ctx.accountSecrets.get("k") } };
  const plugin = testPlugin(definition, { permissions: ["secrets:account"] });
  assert.equal((await plugin.route("POST", "/k", { body: { v: "s" } })).body, "s");
  assert.equal((await plugin.route("GET", "/k")).body, "s");
  await assert.rejects(testPlugin(definition).route("GET", "/k"), /secrets:account/);
});

test("a plugin key that cannot be read is not replaced, and a new one is created only once", async (t) => {
  const rootDir = await tempDir("noyau-plugin-key-");
  const file = path.join(rootDir, "secret.key");
  const open = () => new PluginStorage({ rootDir, granted: () => [] });
  const [first, second] = await Promise.all([open()].flatMap((storage) => [storage.secretKey(), storage.secretKey()]));
  assert.deepEqual(first, second);
  const saved = await fs.readFile(file, "utf8");
  assert.equal(saved, first.toString("base64"));
  const storage = open();
  const reading = t.mock.method(fs, "readFile", async () => { throw Object.assign(new Error("too many open files"), { code: "EMFILE" }); });
  await assert.rejects(storage.secretKey(), { code: "EMFILE" });
  reading.mock.restore();
  assert.equal(await fs.readFile(file, "utf8"), saved);
  assert.deepEqual(await storage.secretKey(), first);
});
