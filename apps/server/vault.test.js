// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { VaultService, seal, upsertEnv } from "./vault.js";

const fastKdf = { N: 2 ** 10, r: 8, p: 1 };
const make = async (extra = {}) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "vault-"));
  return { dataDir, vault: new VaultService({ dataDir, kdf: fastKdf, ...extra }) };
};

test("values are encrypted at rest and only readable with the UI token", async () => {
  const { dataDir, vault } = await make();
  await assert.rejects(vault.setup("p", "court"), /too short/);
  const { token } = await vault.setup("p", "mot de passe maître solide");
  const { id } = await vault.save("p", token, { service: "YouTube", username: "user@example.test", values: { password: "S3cret-value!" } });
  const raw = await fs.readFile(path.join(dataDir, "vault", "p.json"), "utf8");
  assert.ok(!raw.includes("S3cret-value!") && !raw.includes("user@example.test"));
  assert.ok(raw.includes("YouTube") && raw.includes("password"));
  await assert.rejects(vault.entries("p", "wrong-token"), (error) => error.statusCode === 423);
  assert.equal((await vault.entries("p", token))[0].username, "user@example.test");
  assert.equal((await vault.reveal("p", token, id, "password")).value, "S3cret-value!");
  const names = await vault.names("p");
  assert.deepEqual((await vault.names("other")).entries, []);
  assert.deepEqual(names.entries.map((entry) => [entry.service, entry.secrets, entry.missing]), [["YouTube", ["password"], []]]);
  assert.ok(!JSON.stringify(names).includes("S3cret"));
  const log = await vault.history("p");
  assert.equal(log[0].action, "reveal");
  assert.ok(!JSON.stringify(log).includes("S3cret"));
});

test("reveal logs how the value left the vault, and only known actions", async () => {
  const { vault } = await make();
  const { token } = await vault.setup("p", "mot de passe maître solide");
  const { id } = await vault.save("p", token, { service: "GitHub", values: { password: "Gh-value-1" } });
  for (const action of ["copy", "bitwarden", "anything"]) assert.equal((await vault.reveal("p", token, id, "password", { action })).value, "Gh-value-1");
  assert.deepEqual((await vault.history("p")).slice(0, 3).map((event) => event.action).sort(), ["bitwarden", "copy", "reveal"]);
});

test("wrong password is refused, then throttled; lock forgets the key; idle relocks", async () => {
  let now = 1_000_000;
  const { vault } = await make({ now: () => now, idleMs: 60_000 });
  await vault.setup("p", "mot de passe maître solide");
  vault.lock("p");
  for (let i = 0; i < 5; i += 1) await assert.rejects(vault.unlock("p", "nope nope nope"), /Incorrect/);
  await assert.rejects(vault.unlock("p", "mot de passe maître solide"), /Too many attempts/);
  now += 61_000;
  const { token } = await vault.unlock("p", "mot de passe maître solide");
  assert.equal((await vault.status("p", token)).unlocked, true);
  now += 61_000;
  assert.equal((await vault.status("p", token)).unlocked, false);
});

test("inject writes the value in the agent's ignored .env and never returns it", async () => {
  const { vault } = await make();
  const { token } = await vault.setup("p", "mot de passe maître solide");
  const project = await fs.mkdtemp(path.join(os.tmpdir(), "proj-"));
  execFileSync("git", ["init", "-q", project]);
  await fs.writeFile(path.join(project, ".gitignore"), ".env\n");
  await fs.writeFile(path.join(project, ".env"), "OTHER=1\nZERNIO_KEY=old\n");
  await vault.save("p", token, { service: "Zernio", values: { "api key": "ab c\"d" } });
  const result = await vault.inject("p", { entry: "zernio", name: "api key", envKey: "ZERNIO_KEY", cwd: project, agent: "Nimbus" });
  assert.ok(!JSON.stringify(result).includes("ab c"));
  assert.equal(await fs.readFile(path.join(project, ".env"), "utf8"), "OTHER=1\nZERNIO_KEY=\"ab c\\\"d\"\n");
  await assert.rejects(vault.inject("p", { entry: "zernio", name: "api key", envKey: "X", file: "../.env", cwd: project }), /project folder/);
  await assert.rejects(vault.inject("p", { entry: "zernio", name: "api key", envKey: "X", file: "config.js", cwd: project }), /\.env/);
  await assert.rejects(vault.inject("other", { entry: "zernio", name: "api key", envKey: "X", cwd: project }), (error) => error.statusCode === 423);
  await assert.rejects(vault.inject("p", { entry: "zernio", name: "api key", envKey: "X", file: ".env.local", cwd: project }), /not gitignored/);
  vault.lock("p");
  await assert.rejects(vault.inject("p", { entry: "zernio", name: "api key", envKey: "X", cwd: project }), (error) => error.statusCode === 423);
});

// The member owns its project: a .env that is a link (soft or hard) or a FIFO must never copy a host file into it.
test("inject refuses a .env that is a symlink, a hard link or a FIFO, and leaves the target alone", async (t) => {
  const { dataDir, vault } = await make();
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const { token } = await vault.setup("p", "mot de passe maître solide");
  await vault.save("p", token, { service: "Zernio", values: { "api key": "v" } });
  const project = await fs.mkdtemp(path.join(os.tmpdir(), "proj-"));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", project]);
  await fs.writeFile(path.join(project, ".gitignore"), ".env*\n");
  const secret = path.join(dataDir, "master-token");
  await fs.writeFile(secret, "MASTER=secret\n");
  const inject = (file) => vault.inject("p", { entry: "zernio", name: "api key", envKey: "K", file, cwd: project });
  await fs.symlink(secret, path.join(project, ".env"));
  await assert.rejects(inject(".env"), (error) => error.statusCode === 403);
  await fs.link(secret, path.join(project, ".env.local"));
  await assert.rejects(inject(".env.local"), (error) => error.statusCode === 403);
  execFileSync("mkfifo", [path.join(project, ".env.test")]);
  await assert.rejects(inject(".env.test"), (error) => error.statusCode === 403);
  assert.equal(await fs.readFile(secret, "utf8"), "MASTER=secret\n");
  assert.equal((await fs.readdir(project)).filter((name) => name.endsWith(".tmp")).length, 0);
  await inject(".env.production");
  assert.equal(await fs.readFile(path.join(project, ".env.production"), "utf8"), "K=v\n");
});

test("an agent request creates an empty entry the founder fills later", async () => {
  const { vault } = await make();
  const { token } = await vault.setup("p", "mot de passe maître solide");
  await vault.request("p", { service: "Instagram", names: ["password", "2fa backup"], agent: "Nimbus" });
  const [entry] = await vault.entries("p", token);
  assert.equal(entry.requestedBy.agent, "Nimbus");
  assert.deepEqual(entry.secrets.map((secret) => secret.filled), [false, false]);
  await vault.save("p", token, { id: entry.id, service: "Instagram", values: { password: "x1", "2fa backup": "y2" } });
  assert.equal((await vault.entries("p", token))[0].requestedBy, null);
  const changed = await vault.changePassword("p", token, "mot de passe maître solide", "un autre mot de passe long");
  assert.equal((await vault.reveal("p", changed.token, entry.id, "password")).value, "x1");
});

test("an agent fills a requested value, locked or not, but never replaces one", async (t) => {
  const { dataDir, vault } = await make();
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const { token } = await vault.setup("p", "mot de passe maître solide");
  await vault.request("p", { service: "Exchange", names: ["API key", "secret"], agent: "Nimbus" });
  const filled = await vault.deposit("p", { service: "exchange", values: { "API key": "key-1" } }, { agent: "Nimbus", via: "agent", keepFilled: true });
  assert.equal(filled.pending, false);
  const [entry] = await vault.entries("p", token);
  assert.equal((await vault.reveal("p", token, entry.id, "API key")).value, "key-1");
  await assert.rejects(vault.deposit("p", { service: "Exchange", values: { "API key": "key-2" } }, { agent: "Nimbus", keepFilled: true }), (error) => error.statusCode === 409);
  vault.lock("p");
  await vault.deposit("p", { service: "Exchange", values: { secret: "s-1" } }, { agent: "Nimbus", keepFilled: true });
  // Waiting for the next unlock still counts as filled.
  await assert.rejects(vault.deposit("p", { service: "Exchange", values: { secret: "s-2" } }, { agent: "Nimbus", keepFilled: true }), (error) => error.statusCode === 409);
  const { token: next } = await vault.unlock("p", "mot de passe maître solide");
  assert.equal((await vault.reveal("p", next, entry.id, "API key")).value, "key-1");
  assert.equal((await vault.reveal("p", next, entry.id, "secret")).value, "s-1");
});

test("upsertEnv replaces or appends one line", () => {
  assert.deepEqual(upsertEnv("A=1\nexport B=2\n", "B", "x"), { content: "A=1\nB=x\n", updated: true });
  assert.deepEqual(upsertEnv("A=1", "C", "a b"), { content: "A=1\nC=\"a b\"\n", updated: false });
});

test("encrypted files can be saved, listed, downloaded, re-encrypted on password change, and removed", async () => {
  const { vault } = await make();
  const { token } = await vault.setup("p", "mot de passe maître solide");
  const raw = Buffer.from("-----BEGIN " + "PRIVATE KEY-----\nSECRET\n-----END " + "PRIVATE KEY-----\n", "utf8");
  const { id } = await vault.save("p", token, {
    service: "Apple APNs",
    files: [{ name: "AuthKey.p8", mime: "application/octet-stream", data: raw.toString("base64") }],
  });
  const [entry] = await vault.entries("p", token);
  assert.deepEqual(entry.files, [{ name: "AuthKey.p8", size: raw.length, mime: "application/octet-stream" }]);
  const downloaded = await vault.readFile("p", token, id, "AuthKey.p8");
  assert.equal(Buffer.from(downloaded.data, "base64").toString("utf8"), raw.toString("utf8"));
  const changed = await vault.changePassword("p", token, "mot de passe maître solide", "nouveau mot de passe maître");
  assert.equal(Buffer.from((await vault.readFile("p", changed.token, id, "AuthKey.p8")).data, "base64").toString("utf8"), raw.toString("utf8"));
  await vault.save("p", changed.token, { id, service: "Apple APNs", removeFiles: ["AuthKey.p8"] });
  assert.deepEqual((await vault.entries("p", changed.token))[0].files, []);
});

test("useValue hands a value to a server-side consumer, logs it and never returns it", async (t) => {
  const { dataDir, vault } = await make();
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const { token } = await vault.setup("p", "mot de passe maître solide");
  await vault.save("p", token, { service: "INSTAGRAM_NOYAU", values: { password: "Typed-in-page!" } });
  const typed = [];
  const result = await vault.useValue("p", { entry: "instagram_noyau", name: "password", agent: "Atlas", purpose: "browser-fill" }, async (value) => typed.push(value));
  assert.deepEqual(result, { service: "INSTAGRAM_NOYAU", secret: "password" });
  assert.deepEqual(typed, ["Typed-in-page!"]);
  assert.equal((await vault.history("p"))[0].action, "browser-fill");
  await assert.rejects(vault.useValue("p", { entry: "nope", name: "password" }, async () => {}), /No entry/);
  vault.lock("p");
  await assert.rejects(vault.useValue("p", { entry: "INSTAGRAM_NOYAU", name: "password" }, async () => {}), (error) => error.statusCode === 423);
});

test("deposit writes at once when unlocked, and seals to the inbox when locked until the next unlock", async (t) => {
  const { dataDir, vault } = await make();
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const { token } = await vault.setup("p", "mot de passe maître solide");
  const open = await vault.deposit("p", { service: "X_NOYAU", username: "noyau", url: "https://x.com", values: { password: "Gen-1-value!" } }, { agent: "Nimbus" });
  assert.equal(open.pending, false);
  assert.equal((await vault.entries("p", token))[0].username, "noyau");
  vault.lock("p");
  const sealed = await vault.deposit("p", { service: "TIKTOK_NOYAU", username: "noyau", values: { password: "Gen-2-value!", email: "a@b.test" } }, { agent: "Nimbus" });
  assert.equal(sealed.pending, true);
  await vault.deposit("p", { service: "x_noyau", values: { password: "Gen-3-value!" } });
  const raw = await fs.readFile(path.join(dataDir, "vault", "p.json"), "utf8");
  assert.ok(!/Gen-\d-value|a@b\.test/.test(raw));
  const names = await vault.names("p");
  assert.deepEqual(names.entries.map((entry) => [entry.service, entry.secrets, entry.missing, Boolean(entry.pending)]), [["X_NOYAU", ["password"], [], true], ["TIKTOK_NOYAU", ["password", "email"], [], true]]);
  const { token: next } = await vault.unlock("p", "mot de passe maître solide");
  const entries = await vault.entries("p", next);
  assert.deepEqual(entries.map((entry) => entry.service), ["X_NOYAU", "TIKTOK_NOYAU"]);
  assert.equal((await vault.reveal("p", next, entries[0].id, "password")).value, "Gen-3-value!");
  assert.equal(entries[0].username, "noyau");
  assert.equal((await vault.reveal("p", next, entries[1].id, "email")).value, "a@b.test");
  assert.equal((await vault.read("p")).pending, undefined);
  assert.ok(!(await vault.names("p")).entries.some((entry) => entry.pending));
  const log = JSON.stringify(await vault.history("p"));
  assert.ok(log.includes("merge-pending") && !/Gen-\d-value/.test(log));
});

test("a vault made before the inbox gets one at unlock; locked before that, deposit refuses; a password change keeps it", async (t) => {
  const { dataDir, vault } = await make();
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  await vault.setup("p", "mot de passe maître solide");
  const old = await vault.read("p");
  delete old.inbox;
  await vault.write("p", old);
  vault.lock("p");
  await assert.rejects(vault.deposit("p", { service: "X", values: { password: "v" } }), (error) => error.statusCode === 423);
  const { token } = await vault.unlock("p", "mot de passe maître solide");
  assert.ok((await vault.read("p")).inbox?.publicKey);
  const { token: changed } = await vault.changePassword("p", token, "mot de passe maître solide", "un autre mot de passe");
  vault.lock("p");
  await vault.deposit("p", { service: "X", values: { password: "after-change" } });
  const { token: again } = await vault.unlock("p", "un autre mot de passe");
  const [entry] = await vault.entries("p", again);
  assert.equal((await vault.reveal("p", again, entry.id, "password")).value, "after-change");
  assert.ok(changed);
});

test("parallel master password attempts share one budget, password change included", async () => {
  const { vault } = await make();
  const { token } = await vault.setup("p", "mot de passe maître solide");
  const outcomes = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => vault.unlock("p", `wrong password ${i}`)));
  assert.equal(outcomes.filter((item) => item.reason?.statusCode === 403).length, 5);
  assert.equal(outcomes.filter((item) => item.reason?.statusCode === 429).length, 7);
  await assert.rejects(vault.changePassword("p", token, "mot de passe maître solide", "un autre mot de passe"), (error) => error.statusCode === 429);
});

const FIRST = "a made up master password";
const SECOND = "another made up password";
const isLocked = (error) => error.statusCode === 423;

test("a save that waited behind a lock, a password change or a stale unlock is refused, and the vault stays whole", async (t) => {
  const open = async () => {
    const made = await make();
    t.after(() => fs.rm(made.dataDir, { recursive: true, force: true }));
    const { token } = await made.vault.setup("p", FIRST);
    await made.vault.save("p", token, { service: "Stripe", values: { key: "v1" } });
    return { vault: made.vault, token };
  };
  const late = { service: "Late", values: { key: "x" } };
  const isWhole = async (vault, password) => {
    vault.lock("p");
    const { token } = await vault.unlock("p", password);
    const entries = await vault.entries("p", token);
    assert.deepEqual(entries.map((entry) => [entry.service, entry.isUnreadable]), [["Stripe", undefined]]);
    assert.equal((await vault.reveal("p", token, entries[0].id, "key")).value, "v1");
  };

  const behindLock = await open();
  for (const start of [() => behindLock.vault.save("p", behindLock.token, late), () => behindLock.vault.saveMany("p", behindLock.token, [late], { action: "import" }), () => behindLock.vault.entries("p", behindLock.token)]) {
    const waiting = start();
    behindLock.vault.lock("p");
    await assert.rejects(waiting, isLocked);
    behindLock.token = (await behindLock.vault.unlock("p", FIRST)).token;
  }
  await isWhole(behindLock.vault, FIRST);

  const behindChange = await open();
  const change = behindChange.vault.changePassword("p", behindChange.token, FIRST, SECOND);
  await Promise.all([change, assert.rejects(behindChange.vault.save("p", behindChange.token, late), isLocked)]);
  await isWhole(behindChange.vault, SECOND);

  const staleUnlock = await open();
  const changing = staleUnlock.vault.changePassword("p", staleUnlock.token, FIRST, SECOND);
  const stale = await staleUnlock.vault.unlock("p", FIRST);
  await changing;
  await assert.rejects(staleUnlock.vault.save("p", stale.token, late), isLocked);
  await isWhole(staleUnlock.vault, SECOND);
});

test("a lock at any turn of the queue: the call is refused or done whole, never with an erased key", async (t) => {
  const { dataDir, vault } = await make();
  const empty = { entries: [] };
  assert.throws(() => vault.applyInput(Buffer.alloc(32), empty, { service: "Late", values: { key: "x" } }, { stage: { added: [], dropped: [] } }), isLocked);
  assert.deepEqual(empty, { entries: [] });
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  let { token } = await vault.setup("p", FIRST);
  const { id } = await vault.save("p", token, { service: "Stripe", values: { key: "v0" }, files: [{ name: "a.p8", data: "QUFB" }] });
  await vault.save("p", token, { id, service: "Stripe", values: { key: "v00" } });
  const [previous] = (await vault.keptValues("p", token)).kept;
  const read = vault.read;
  const calls = {
    entries: async () => assert.ok((await vault.entries("p", token)).every((entry) => !entry.isUnreadable)),
    decryptedEntries: async () => assert.ok((await vault.decryptedEntries("p", token)).some((entry) => entry.service === "Stripe")),
    save: () => vault.save("p", token, { id, service: "Stripe", values: { key: "v1" } }),
    create: () => vault.save("p", token, { service: "New", values: { key: "n" } }),
    saveMany: () => vault.saveMany("p", token, [{ service: "Imported", values: { key: "i" } }], { action: "import" }),
    deposit: () => vault.deposit("p", { service: "Sent", values: { key: "s" } }),
    reveal: async () => assert.match((await vault.reveal("p", token, id, "key")).value, /^v/),
    readFile: async () => assert.equal((await vault.readFile("p", token, id, "a.p8")).data, "QUFB"),
    remove: async () => vault.remove("p", token, (await vault.save("p", token, { service: "Gone" })).id),
    keptValues: async () => assert.ok((await vault.keptValues("p", token)).kept.every((record) => record.isReadable)),
    revealKept: async () => assert.equal((await vault.revealKept("p", token, previous.id, "key")).value, "v0"),
    restoreKept: () => vault.restoreKept("p", token, previous.id),
    dismissExposed: () => vault.dismissExposed("p", token, id),
  };
  const outcomes = new Set();
  for (const [name, call] of Object.entries(calls)) {
    for (let turns = 0; turns < 12; turns += 1) {
      vault.read = async (scope) => {
        const stored = await read.call(vault, scope);
        let later = Promise.resolve();
        for (let turn = 0; turn < turns; turn += 1) later = later.then(() => {});
        void later.then(() => vault.lock("p"));
        return stored;
      };
      await call().then(() => outcomes.add("done"), (error) => { outcomes.add("refused"); assert.equal(error.statusCode, 423, `${name}, lock after ${turns} turns: ${error.message}`); });
      vault.read = read;
      vault.lock("p");
      token = (await vault.unlock("p", FIRST)).token;
      assert.deepEqual((await vault.entries("p", token)).filter((entry) => entry.isUnreadable).map((entry) => entry.service), [], `${name}, lock after ${turns} turns`);
    }
  }
  assert.deepEqual([...outcomes].sort(), ["done", "refused"], "the lock fell on both sides of the check");
});

test("a vault damaged by an earlier version: healthy entries work, the unreadable one is named and never touched", async (t) => {
  const { dataDir, vault } = await make();
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const { token } = await vault.setup("p", FIRST);
  const healthy = await vault.save("p", token, { service: "Stripe", values: { key: "v1" } });
  const { id } = await vault.save("p", token, { service: "Late", values: { key: "x" } });
  const stored = await vault.read("p");
  stored.entries[1].data = seal(crypto.randomBytes(32), { values: { key: "x" } });
  await vault.write("p", stored);
  const damaged = JSON.stringify(stored.entries[1].data);

  assert.deepEqual((await vault.entries("p", token)).map((entry) => [entry.service, Boolean(entry.isUnreadable)]), [["Stripe", false], ["Late", true]]);
  assert.deepEqual((await vault.decryptedEntries("p", token)).map((entry) => entry.service), ["Stripe"]);
  const isNamed = (error) => error.statusCode === 422 && error.message.includes('"Late"');
  await assert.rejects(vault.save("p", token, { id, service: "Late", values: { key: "y" } }), isNamed);
  await assert.rejects(vault.remove("p", token, id), isNamed, "a plain deletion could not be undone");
  await assert.rejects(vault.reveal("p", token, id, "key"), isNamed);
  await assert.rejects(vault.deposit("p", { service: "Late", values: { other: "y" } }, { agent: "Nimbus" }), isNamed);
  await vault.save("p", token, { id: healthy.id, service: "Stripe", values: { key: "v2" } });

  // Sent while locked: the one for the unreadable entry waits, the other one joins its own.
  vault.lock("p");
  await vault.deposit("p", { service: "Late", values: { other: "y" } });
  await vault.deposit("p", { service: "Stripe", values: { hook: "h1" } });
  const { token: again } = await vault.unlock("p", FIRST);
  const { token: next } = await vault.changePassword("p", again, FIRST, SECOND);
  assert.deepEqual([(await vault.reveal("p", next, healthy.id, "key")).value, (await vault.reveal("p", next, healthy.id, "hook")).value], ["v2", "h1"]);
  const after = await vault.read("p");
  assert.equal(JSON.stringify(after.entries.find((entry) => entry.id === id).data), damaged, "not one byte of it changed");
  assert.deepEqual(after.pending.map((item) => item.service), ["Late"]);
});
