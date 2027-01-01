// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AutomationService, automationSecretKey } from "./automations.js";
import { BiometricAuthService } from "./biometric-auth.js";
import { LinearAccountStore } from "./linear-client.js";
import { LinkedEnvironmentsStore } from "./linked-environments.js";
import { rotateMasterKey, rotationSummary } from "./master-key-rotation.js";
import { oneNoteSecretKey } from "./onenote.js";
import { PasskeyService } from "./passkey-auth.js";
import { createSessionToken, loadSigningSecret, verifySessionToken } from "./security.js";
import { open, seal } from "./vault.js";

const OLD = "court123";
const profile = { name: "Alex", passwordHash: "h", passwordSalt: "s", passwordUpdatedAt: 1 };

async function dataDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-rotate-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const write = (name, value) => fs.writeFile(path.join(dir, name), typeof value === "string" ? value : JSON.stringify(value));
  const profiles = { get: (id) => (id === "admin" ? profile : null) };
  const autoKey = automationSecretKey(OLD);
  await write("access-token", `${OLD}\n`);
  await write("profiles.json", { admin: profile });
  await write("automations.json", { task1: { id: "task1", profileId: "admin", webhook: { pathBox: seal(autoKey, "hook-path"), signature: { box: seal(autoKey, "whsec"), header: "x-hub-signature-256" } } }, broken: { webhook: { pathBox: seal(automationSecretKey("other"), "x") } } });
  await write("onenote-sync.json", { admin: { token: seal(oneNoteSecretKey(OLD), { refresh: "r1" }), secret: seal(oneNoteSecretKey(OLD), "client-secret") } });
  const bio = new BiometricAuthService({ file: path.join(dir, "x"), profiles, secret: OLD });
  const pass = new PasskeyService({ file: path.join(dir, "y"), profiles, secret: OLD });
  await write("biometric-devices.json", { d1: { profileId: "admin", expiresAt: Date.now() + 86400000, stamp: bio.stamp("admin"), hash: "00" }, d2: { profileId: "admin", expiresAt: Date.now() + 86400000, stamp: "revoked-long-ago", hash: "00" } });
  await write("passkeys.json", { k1: { profileId: "admin", name: "Mac", stamp: pass.stamp("admin") } });
  const signing = await loadSigningSecret(path.join(dir, "signing-key"), OLD);
  return { dir, profiles, signing };
}

const read = async (dir, name) => JSON.parse(await fs.readFile(path.join(dir, name), "utf8"));

test("the rotation writes a strong key to the vault and the config, and every derived secret still opens", async (t) => {
  const { dir, profiles, signing } = await dataDir(t);
  const oldSession = createSessionToken({ profileId: "admin", issuedAt: Date.now() }, signing);
  let vaulted = null;
  const report = await rotateMasterKey({ dataDir: dir, storeInVault: async (value) => { vaulted = value; } });
  const key = (await fs.readFile(path.join(dir, "access-token"), "utf8")).trim();
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(vaulted, key);
  assert.equal(((await fs.stat(path.join(dir, "access-token"))).mode & 0o777), 0o600);
  assert.equal(JSON.stringify(report).includes(key), false, "the report never carries the key");

  const automations = new AutomationService({ file: path.join(dir, "automations.json"), threads: {}, secretKey: automationSecretKey(key) });
  await automations.store.load();
  const task = automations.store.get("task1");
  assert.equal(automations.reveal(task.webhook.pathBox), "hook-path");
  assert.equal(automations.reveal(task.webhook.signature.box), "whsec");
  assert.deepEqual(report.automations, { resealed: 2, unreadable: 1 });

  const onenote = await read(dir, "onenote-sync.json");
  assert.deepEqual(open(oneNoteSecretKey(key), onenote.admin.token), { refresh: "r1" });
  assert.equal(open(oneNoteSecretKey(key), onenote.admin.secret), "client-secret");

  const bio = new BiometricAuthService({ file: path.join(dir, "biometric-devices.json"), profiles, secret: key });
  await bio.load();
  assert.equal(bio.active("d1", "admin"), true, "an enrolled phone keeps working");
  assert.equal(bio.active("d2", "admin"), false, "a revoked one does not come back");
  assert.deepEqual(report.biometric, { restamped: 1, stale: 1 });
  const passkeys = new PasskeyService({ file: path.join(dir, "passkeys.json"), profiles, secret: key });
  await passkeys.load();
  assert.equal(passkeys.hasAny("admin"), true);

  // Sessions and agent tokens are signed by the new key: one sign-in for everyone, and the separate key is gone.
  await assert.rejects(fs.access(path.join(dir, "signing-key")));
  assert.equal(await loadSigningSecret(path.join(dir, "signing-key"), key), key);
  assert.equal(verifySessionToken(oldSession, key, 86400000), null);
  assert.equal(report.signingKeyRetired, true);

  const backup = path.join(dir, path.basename(report.backup));
  assert.equal((await fs.stat(backup)).mode & 0o777, 0o700);
  assert.equal((await fs.readFile(path.join(backup, "access-token"), "utf8")).trim(), OLD);
  assert.ok(await fs.readFile(path.join(backup, "signing-key"), "utf8"));
});

test("a failed write puts every file and the vault back", async (t) => {
  const { dir } = await dataDir(t);
  const snapshot = await fs.readFile(path.join(dir, "automations.json"), "utf8");
  const vault = [];
  // The key file is written last: every data file before it was already resealed when this fails.
  const write = async (file, content) => { if (file.endsWith("access-token")) throw new Error("disk full"); await fs.writeFile(file, content); };
  await assert.rejects(rotateMasterKey({ dataDir: dir, write, storeInVault: async (value) => { vault.push(value); } }), /Key rotation canceled.*disk full/);
  assert.deepEqual(vault.slice(1), [OLD], "the vault gets the old key back");
  assert.equal((await fs.readFile(path.join(dir, "access-token"), "utf8")).trim(), OLD);
  assert.equal(await fs.readFile(path.join(dir, "automations.json"), "utf8"), snapshot);
  await fs.access(path.join(dir, "signing-key"));
});

// Made-up stores written by the real services, for an access key of any length.
async function linkedDataDir(t, accessKey) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-rotate-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, "access-token"), `${accessKey}\n`);
  const signing = await loadSigningSecret(path.join(dir, "signing-key"), accessKey);
  const sent = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    sent.push(options.headers.authorization);
    return new Response(JSON.stringify({ data: { viewer: { id: "u1", name: "Alex" }, teams: { nodes: [] } } }));
  });
  const linear = new LinearAccountStore(path.join(dir, "linear-accounts.json"), signing);
  await linear.connect("admin", "lin_made_up_admin");
  await linear.connect("member", "lin_made_up_member");
  const machines = new LinkedEnvironmentsStore(path.join(dir, "linked-environments.json"), signing);
  await machines.add({ name: "Studio", url: "https://studio.example.com", token: "made-up-studio" });
  await machines.add({ name: "No token", url: "https://open.example.com" });
  return { dir, sent };
}

for (const length of [11, 31, 32, 43, 64]) {
  test(`Linear accounts and linked machines still work after replacing a key of ${length} characters`, async (t) => {
    const { dir, sent } = await linkedDataDir(t, "k".repeat(length));
    const dry = await rotateMasterKey({ dataDir: dir, dryRun: true });
    assert.deepEqual([dry.linear, dry.linkedEnvironments], [{ resealed: 2, unreadable: 0 }, { resealed: 1, unreadable: 0 }]);
    const report = await rotateMasterKey({ dataDir: dir });
    assert.deepEqual([report.linear, report.linkedEnvironments], [{ resealed: 2, unreadable: 0 }, { resealed: 1, unreadable: 0 }]);

    const signing = await loadSigningSecret(path.join(dir, "signing-key"), (await fs.readFile(path.join(dir, "access-token"), "utf8")).trim());
    const linear = new LinearAccountStore(path.join(dir, "linear-accounts.json"), signing);
    await linear.load();
    sent.length = 0;
    await linear.client("admin").viewer();
    await linear.client("member").viewer();
    assert.deepEqual(sent, ["lin_made_up_admin", "lin_made_up_member"]);
    const machines = new LinkedEnvironmentsStore(path.join(dir, "linked-environments.json"), signing);
    await machines.load();
    assert.deepEqual(machines.items.map((item) => machines.tokenFor(item)), ["made-up-studio", ""]);

    assert.deepEqual((await fs.readdir(report.backup)).sort(), ["access-token", "linear-accounts.json", "linked-environments.json", ...(length < 32 ? ["signing-key"] : [])]);
    assert.match(rotationSummary(report, { backupName: "backup-folder" }).join("\n"), /backup-folder \(delete once Noyau is verified\)/);
  });
}

test("a failed write also puts Linear accounts and linked machines back", async (t) => {
  const { dir } = await linkedDataDir(t, "court123");
  const files = ["linear-accounts.json", "linked-environments.json", "signing-key"];
  const content = () => Promise.all(files.map((name) => fs.readFile(path.join(dir, name), "utf8")));
  const before = await content();
  const write = async (file, text) => { if (file.endsWith("access-token")) throw new Error("disk full"); await fs.writeFile(file, text); };
  await assert.rejects(rotateMasterKey({ dataDir: dir, write }), /disk full/);
  assert.deepEqual(await content(), before);
});
