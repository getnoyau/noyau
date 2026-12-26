// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { agentToken } from "./agent-tokens.js";
import { ATLAS, startServer } from "./test-support/real-server.js";
import { VaultService, open, seal } from "./vault.js";

// Made-up vaults only.
const PASSWORD = "a made up master password";
const DAY = 24 * 60 * 60_000;
const kdf = { N: 2 ** 10, r: 8, p: 1 };
const MB = 1024 * 1024;

async function make(t) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "vault-kept-"));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const clock = { now: Date.parse("2026-12-01T10:00:00Z") };
  const vault = new VaultService({ dataDir, kdf, now: () => clock.now, idleMs: 400 * DAY });
  const { token } = await vault.setup("p", PASSWORD);
  const blobs = () => fs.readdir(path.join(dataDir, "vault", "p.kept")).catch(() => []);
  const kept = async (use = token) => (await vault.keptValues("p", use)).kept;
  return { dataDir, vault, token, clock, blobs, kept };
}
const file = (name, text) => ({ name, mime: "text/plain", data: Buffer.from(text).toString("base64") });
const bigFile = (name) => ({ name, mime: "application/octet-stream", data: crypto.randomBytes(2 * MB).toString("base64") });
const textOf = (result) => Buffer.from(result.data, "base64").toString();
const status = (code) => (error) => error.statusCode === code;

test("a save keeps what it replaced or removed, sealed, and nothing when nothing is lost", async (t) => {
  const { dataDir, vault, token, kept, blobs } = await make(t);
  const { id } = await vault.save("p", token, { service: "Stripe", username: "old@example.com", values: { key: "Old-key-1", hook: "Old-hook-1" }, files: [file("a.p8", "Old-file-1")] });
  await vault.save("p", token, { id, service: "Stripe", values: { extra: "New-1", key: "" } });
  await vault.save("p", token, { id, service: "Stripe", values: { key: "Old-key-1" } });
  assert.deepEqual(await kept(), [], "additions and unchanged values keep nothing");

  await vault.save("p", token, { id, service: "Stripe EU", username: "new@example.com", values: { key: "New-key-1" }, remove: ["hook"], files: [file("a.p8", "New-file-1")] });
  const [record] = await kept();
  assert.deepEqual([record.service, record.fields, record.secrets, record.files, record.isDeleted, record.actor, record.expiresAt], ["Stripe", { service: "Stripe", username: "old@example.com" }, ["key", "hook"], [{ name: "a.p8", size: 10, isKept: true }], false, "fondateur", "2026-12-31T10:00:00.000Z"]);
  assert.equal((await vault.revealKept("p", token, record.id, "hook")).value, "Old-hook-1");
  const disk = await fs.readFile(vault.file("p"), "utf8") + (await Promise.all((await blobs()).map((name) => fs.readFile(path.join(dataDir, "vault", "p.kept", name), "latin1")))).join("");
  const log = JSON.stringify(await vault.history("p"));
  for (const secret of ["Old-key-1", "Old-hook-1", "Old-file-1", "old@example.com"]) assert.ok(!disk.includes(secret) && !JSON.stringify(record.secrets).includes(secret) && !log.includes(secret), `${secret} is never readable`);
  assert.ok(log.includes("reveal-previous"));
});

test("one value or everything comes back, and a restore can be undone", async (t) => {
  const { vault, token, kept } = await make(t);
  const { id } = await vault.save("p", token, { service: "Stripe", notes: "Old notes", values: { key: "Old-key-1", hook: "Old-hook-1" }, files: [file("a.p8", "Old-file-1")] });
  await vault.save("p", token, { id, service: "Stripe", notes: "New notes", values: { key: "New-key-1" }, remove: ["hook"], removeFiles: ["a.p8"] });
  const [record] = await kept();
  const value = async (name) => (await vault.reveal("p", token, id, name)).value;

  await vault.restoreKept("p", token, record.id, { secret: "hook" });
  assert.deepEqual([await value("hook"), await value("key")], ["Old-hook-1", "New-key-1"]);
  await assert.rejects(vault.restoreKept("p", token, record.id, { secret: "unknown" }), status(404));
  assert.deepEqual((await vault.restoreKept("p", token, record.id)).missing, []);
  const [entry] = await vault.entries("p", token);
  assert.deepEqual([entry.notes, await value("key"), textOf(await vault.readFile("p", token, id, "a.p8"))], ["Old notes", "Old-key-1", "Old-file-1"]);

  const [undo] = await kept();
  assert.equal(undo.action, "restore");
  await vault.restoreKept("p", token, undo.id);
  assert.deepEqual([(await vault.entries("p", token))[0].notes, await value("key")], ["New notes", "New-key-1"]);
});

test("a deleted entry leaves the agents' list at once and comes back whole, under a free name", async (t) => {
  const { vault, token, kept, blobs } = await make(t);
  const { id } = await vault.save("p", token, { service: "Stripe", username: "me@example.com", values: { key: "Key-1", empty: "" }, files: [file("a.p8", "File-1")] });
  await vault.remove("p", token, id);
  assert.deepEqual([(await vault.names("p")).entries, await vault.entries("p", token)], [[], []]);
  await assert.rejects(vault.useValue("p", { entry: "Stripe", name: "key" }, async () => {}), status(404));
  const other = await vault.save("p", token, { service: "stripe", values: { key: "Key-2" } });
  const [record] = await kept();
  assert.equal(record.isDeleted, true);

  const back = await vault.restoreKept("p", token, record.id);
  assert.deepEqual([back.id, back.service], [id, "Stripe (2)"]);
  const entry = (await vault.entries("p", token)).find((item) => item.id === id);
  assert.deepEqual([entry.username, entry.secrets, entry.files.length], ["me@example.com", [{ name: "key", filled: true }, { name: "empty", filled: false }], 1]);
  assert.equal((await vault.reveal("p", token, other.id, "key")).value, "Key-2");
  assert.deepEqual([await kept(), await blobs()], [[], []], "back in the vault, no longer kept beside it");
});

test("deleting permanently and forgetting erase the previous values and files at once", async (t) => {
  const { vault, token, kept, blobs } = await make(t);
  const add = async (service) => { const { id } = await vault.save("p", token, { service, values: { key: "1" }, files: [file("a.p8", "File-1")] }); await vault.save("p", token, { id, service, values: { key: "2" }, files: [file("a.p8", "File-2")] }); return id; };
  const [live, deleted, gone] = [await add("Live"), await add("Deleted"), await add("Gone")];
  await vault.remove("p", token, deleted);
  assert.equal((await blobs()).length, 4);
  await vault.remove("p", token, gone, { permanent: true });
  await vault.forgetKept("p", token, live);
  await vault.forgetKept("p", token, deleted);
  assert.deepEqual([await kept(), await blobs()], [[], []]);
  assert.equal((await vault.reveal("p", token, live, "key")).value, "2");
  await assert.rejects(vault.forgetKept("p", token, live), status(404));
  assert.deepEqual((await vault.history("p")).filter((event) => /forget|delete/.test(event.action)).map((event) => [event.action, event.service]), [["delete-permanent", "Deleted"], ["forget", "Live"], ["delete-permanent", "Gone"], ["delete", "Deleted"]]);
});

test("after 30 days nothing is offered, and the daily pass erases it while the vault is locked", async (t) => {
  const { dataDir, vault, token, clock, kept, blobs } = await make(t);
  const { id } = await vault.save("p", token, { service: "Stripe", values: { key: "1" }, files: [file("a.p8", "File-1")] });
  await vault.save("p", token, { id, service: "Stripe", values: { key: "2" }, removeFiles: ["a.p8"] });
  const [record] = await kept();
  const orphan = path.join(dataDir, "vault", "p.kept", crypto.randomUUID());
  await fs.writeFile(orphan, "left by a crash");
  clock.now += 30 * DAY - 1;
  await vault.sweepKept();
  assert.deepEqual([(await kept()).length, (await blobs()).length], [1, 1], "still there one moment before, the unnamed file is gone");
  clock.now += 1;
  assert.deepEqual(await kept(), []);
  await assert.rejects(vault.restoreKept("p", token, record.id), status(404));
  vault.lock("p");
  await vault.sweepKept();
  assert.deepEqual([await blobs(), (await vault.read("p")).kept], [[], undefined]);
  assert.equal((await vault.reveal("p", (await vault.unlock("p", PASSWORD)).token, id, "key")).value, "2");
});

test("a new master password carries the previous values over, and the old one no longer opens them", async (t) => {
  const { vault, token, kept } = await make(t);
  const { id } = await vault.save("p", token, { service: "Stripe", values: { key: "Old-1" }, files: [file("a.p8", "File-1")] });
  await vault.save("p", token, { id, service: "Stripe", values: { key: "New-1" }, removeFiles: ["a.p8"] });
  const before = await vault.read("p");
  const { token: next } = await vault.changePassword("p", token, PASSWORD, "another made up password");
  const [record] = await kept(next);
  assert.equal(record.isReadable, true);
  await vault.restoreKept("p", next, record.id);
  assert.equal((await vault.reveal("p", next, id, "key")).value, "Old-1");
  assert.equal(textOf(await vault.readFile("p", next, id, "a.p8")), "File-1");
  assert.notEqual((await vault.read("p")).inbox.publicKey, before.inbox.publicKey);
});

test("a damaged previous value stays apart: the others survive a password change", async (t) => {
  const { vault, token, kept } = await make(t);
  const { id } = await vault.save("p", token, { service: "Stripe", values: { key: "v1" } });
  for (const value of ["v2", "v3"]) await vault.save("p", token, { id, service: "Stripe", values: { key: value } });
  const stored = await vault.read("p");
  stored.kept[0].box.tag = Buffer.alloc(16).toString("base64");
  await vault.write("p", stored);
  const { token: next } = await vault.changePassword("p", token, PASSWORD, "another made up password");
  const records = await kept(next);
  assert.deepEqual(records.map((record) => record.isReadable), [true, false]);
  assert.equal((await vault.revealKept("p", next, records[0].id, "key")).value, "v2");
  await assert.rejects(vault.restoreKept("p", next, records[1].id), status(422));
});

// An older Noyau rewrites the file with the fields it knows and leaves the others; at a password change it seals the inbox key again.
test("previous values survive a stay on an older version, password change included", async (t) => {
  const { dataDir, vault, token } = await make(t);
  const { id } = await vault.save("p", token, { service: "Stripe", values: { key: "Old-1" } });
  await vault.save("p", token, { id, service: "Stripe", values: { key: "New-1" } });
  const oldKey = Buffer.from(vault.session("p").key);
  const stored = await vault.read("p");
  const newKey = crypto.scryptSync("another made up password", Buffer.from(stored.kdf.salt, "base64"), 32, { N: kdf.N, r: kdf.r, p: kdf.p });
  await vault.write("p", { ...stored, check: seal(newKey, open(oldKey, stored.check)), inbox: { ...stored.inbox, privateKey: seal(newKey, open(oldKey, stored.inbox.privateKey)) }, entries: stored.entries.map((entry) => ({ ...entry, data: seal(newKey, open(oldKey, entry.data)) })) });
  const upgraded = new VaultService({ dataDir, kdf, now: vault.now });
  const { token: next } = await upgraded.unlock("p", "another made up password");
  const [record] = (await upgraded.keptValues("p", next)).kept;
  assert.equal((await upgraded.revealKept("p", next, record.id, "key")).value, "Old-1");
});

test("kept files stop at 40 MB: the oldest leave only once agreed, values never", async (t) => {
  const { vault, token, kept, blobs } = await make(t);
  const names = Array.from({ length: 20 }, (_, index) => `f${index}.bin`);
  const { id } = await vault.save("p", token, { service: "Big", values: { key: "v1" }, files: names.map(bigFile) });
  await vault.save("p", token, { id, service: "Big", values: { key: "v2" }, removeFiles: names });
  assert.equal((await blobs()).length, 20, "exactly 40 MB fits");
  const { id: small } = await vault.save("p", token, { service: "Small", files: [bigFile("s.bin")] });
  const saved = await fs.readFile(vault.file("p"), "utf8");
  await assert.rejects(vault.remove("p", token, small), (error) => error.code === "keptfull" && error.files.length === 1 && error.files[0].name === "f0.bin" && error.files[0].service === "Big");
  assert.equal(await fs.readFile(vault.file("p"), "utf8"), saved, "refused: nothing changed");
  await vault.remove("p", token, small, { dropOldest: true });
  const records = await kept();
  assert.deepEqual([records[0].files, records[1].files.filter((item) => !item.isKept).map((item) => item.name), records[1].secrets, (await blobs()).length], [[{ name: "s.bin", size: 2 * MB, isKept: true }], ["f0.bin"], ["key"], 20]);
  assert.deepEqual((await vault.restoreKept("p", token, records[1].id)).missing, ["f0.bin"]);
});

test("a write that fails leaves the vault as it was, and no kept file behind", async (t) => {
  const { vault, token, blobs, kept } = await make(t);
  const { id } = await vault.save("p", token, { service: "Stripe", values: { key: "v1" }, files: [file("a.p8", "File-1")] });
  const write = vault.write;
  vault.write = async () => { throw new Error("disk full"); };
  await assert.rejects(vault.save("p", token, { id, service: "Stripe", values: { key: "v2" }, removeFiles: ["a.p8"] }), /disk full/);
  vault.write = write;
  assert.deepEqual([await kept(), await blobs(), (await vault.reveal("p", token, id, "key")).value], [[], [], "v1"]);
});

test("a server killed while saving: every confirmed value is current or kept, and the vault opens", { timeout: 60_000 }, async (t) => {
  const { dataDir, vault, token } = await make(t);
  const { id } = await vault.save("p", token, { service: "Stripe", values: { key: "v0" }, files: [file("a.p8", "file of v0")] });
  const script = `
    import { VaultService } from ${JSON.stringify(new URL("./vault.js", import.meta.url).href)};
    const vault = new VaultService({ dataDir: process.argv[1], kdf: ${JSON.stringify(kdf)} });
    const { token } = await vault.unlock("p", ${JSON.stringify(PASSWORD)});
    for (let i = Number(process.argv[2]); ; i += 1) {
      await vault.save("p", token, { id: ${JSON.stringify(id)}, service: "Stripe", values: { key: "v" + i }, files: [{ name: "a.p8", data: Buffer.from("file of v" + i).toString("base64") }] });
      process.stdout.write(i + "\\n");
    }`;
  let confirmed = 0;
  for (let round = 0; round < 8; round += 1) {
    const child = spawn(process.execPath, ["--input-type=module", "-e", script, dataDir, String(confirmed + 1)], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    await new Promise((resolve) => { child.stdout.on("data", (chunk) => { out += chunk; if (out.split("\n").length > 3 + round) setTimeout(() => child.kill("SIGKILL"), round); }); child.on("close", resolve); });
    confirmed = Math.max(confirmed, ...out.split("\n").slice(0, -1).map(Number));
    const survivor = new VaultService({ dataDir, kdf });
    const { token: next } = await survivor.unlock("p", PASSWORD);
    const current = Number((await survivor.reveal("p", next, id, "key")).value.slice(1));
    assert.ok(current >= confirmed, `v${confirmed} was confirmed, v${current} is current`);
    confirmed = current;
    const { kept } = await survivor.keptValues("p", next);
    const values = await Promise.all(kept.filter((record) => record.secrets.includes("key")).map(async (record) => (await survivor.revealKept("p", next, record.id, "key")).value));
    for (let i = 0; i < current; i += 1) assert.ok(values.includes(`v${i}`), `v${i} is kept`);
    await survivor.sweepKept();
    const restored = await survivor.restoreKept("p", next, kept.at(-1).id, { file: "a.p8" });
    assert.deepEqual([restored.missing, textOf(await survivor.readFile("p", next, id, "a.p8"))], [[], "file of v0"]);
  }
});

test("two saves at the same time: one follows the other and the first one's value is kept", async (t) => {
  const { vault, token, kept } = await make(t);
  const { id } = await vault.save("p", token, { service: "Stripe", values: { key: "v0" } });
  await Promise.all(["v1", "v2"].map((key) => vault.save("p", token, { id, service: "Stripe", values: { key } })));
  assert.equal((await vault.reveal("p", token, id, "key")).value, "v2");
  assert.deepEqual(await Promise.all((await kept()).map(async (record) => (await vault.revealKept("p", token, record.id, "key")).value)), ["v1", "v0"]);
});

test("a save waiting behind a lock or a password change is refused, never sealed with a dead key", async (t) => {
  const { vault, token } = await make(t);
  await vault.save("p", token, { service: "Stripe", values: { key: "v1" } });
  const behindLock = vault.save("p", token, { service: "Late", values: { key: "x" } });
  vault.lock("p");
  await assert.rejects(behindLock, status(423));
  const { token: second } = await vault.unlock("p", PASSWORD);
  const change = vault.changePassword("p", second, PASSWORD, "another made up password");
  const behindChange = vault.save("p", second, { service: "Late", values: { key: "x" } });
  await Promise.all([change, assert.rejects(behindChange, status(423))]);
  vault.lock("p");
  const { token: third } = await vault.unlock("p", "another made up password");
  // Unlocked with the former password while it was being replaced: that session holds a key that opens nothing any more.
  const again = vault.changePassword("p", third, "another made up password", PASSWORD);
  const stale = await vault.unlock("p", "another made up password").catch(() => null);
  await again;
  if (stale) await assert.rejects(vault.save("p", stale.token, { service: "Late", values: { key: "x" } }), status(423));
  const { token: last } = await vault.unlock("p", PASSWORD);
  assert.deepEqual((await vault.entries("p", last)).map((entry) => entry.service), ["Stripe"]);
});

test("the routes of previous values on a real server: the owner's unlocked session only, never an agent", { timeout: 120_000 }, async (t) => {
  const { master, alex, sam, anyone } = await startServer(t);
  const agent = anyone(agentToken(master, "atlas-agent"));
  const base = `/api/projects/${ATLAS}/vault`;
  const { data: { token } } = await alex("POST", `${base}/setup`, { json: { password: PASSWORD } });
  const headers = { "x-noyau-vault": token };
  const { data: { id } } = await alex("POST", `${base}/entries`, { json: { service: "Stripe", values: { key: "Old-1" } }, headers });
  await alex("POST", `${base}/entries`, { json: { id, service: "Stripe", values: { key: "New-1" } }, headers });
  const [record] = (await alex("GET", `${base}/kept`, { headers })).data.kept;
  const routes = [["GET", `${base}/kept`], ["POST", `${base}/kept/${record.id}/reveal`, { name: "key" }], ["POST", `${base}/kept/${record.id}/restore`, {}], ["DELETE", `${base}/entries/${id}/kept`], ["POST", `${base}/entries/${id}/exposed/dismiss`], ["DELETE", `${base}/entries/${id}?permanent=1`]];
  for (const [method, url, json] of routes) {
    // The agent even holds the vault session here: its token alone must be enough to refuse it.
    const byAgent = await agent(method, url, { json, headers });
    assert.deepEqual([byAgent.status, byAgent.data?.code], [403, "person-only"], `agent: ${method} ${url}`);
    assert.ok([403, 404].includes((await sam(method, url, { json, headers })).status), `another member: ${method} ${url}`);
    assert.equal((await alex(method, url, { json })).status, 423, `no vault session: ${method} ${url}`);
  }
  assert.equal((await alex("POST", `${base}/kept/${record.id}/reveal`, { json: { name: "key" }, headers })).data.value, "Old-1");
  assert.equal((await alex("POST", `${base}/kept/${record.id}/restore`, { json: { secret: "key" }, headers })).status, 200);
  assert.equal((await alex("POST", `${base}/entries/${id}/reveal`, { json: { name: "key" }, headers })).data.value, "Old-1");
  assert.equal((await alex("DELETE", `${base}/entries/${id}`, { headers })).status, 200);
  assert.equal((await alex("GET", `${base}/kept`, { headers })).data.kept[0].isDeleted, true);
  assert.equal((await alex("DELETE", `${base}/entries/${id}/kept`, { headers })).status, 200);
  assert.deepEqual((await alex("GET", `${base}/kept`, { headers })).data.kept, []);
});

// What an earlier version could write: an entry sealed after the key had been erased.
async function damage(vault, id, data, key = Buffer.alloc(32)) {
  const stored = await vault.read("p");
  stored.entries.find((entry) => entry.id === id).data = seal(key, data);
  await vault.write("p", stored);
}

test("unlocking repairs the damaged entries it can, keeps no damaged copy, and asks to change them until told", async (t) => {
  const { dataDir, vault, token, kept } = await make(t);
  const { id: healthy } = await vault.save("p", token, { service: "GitHub", values: { password: "gh" } });
  const { id } = await vault.save("p", token, { service: "Stripe", values: { key: "x" } });
  const { id: lost } = await vault.save("p", token, { service: "Lost", values: { key: "x" } });
  const file = { name: "a.p8", mime: "text/plain", size: 6, data: Buffer.from("File-1").toString("base64") };
  await damage(vault, id, { username: "me", values: { key: "Late-1" }, files: { "a.p8": file } });
  await damage(vault, lost, { values: { key: "x" } }, crypto.randomBytes(32));
  const stored = await vault.read("p");
  const damagedBox = stored.entries.find((entry) => entry.id === id).data.ct;
  const lostBox = stored.entries.find((entry) => entry.id === lost).data;
  const healthyBox = stored.entries.find((entry) => entry.id === healthy).data;
  vault.lock("p");
  await vault.deposit("p", { service: "Stripe", values: { hook: "h1" } });

  const { token: next } = await vault.unlock("p", PASSWORD);
  const flags = async (use) => (await vault.entries("p", use)).map((entry) => [entry.service, Boolean(entry.isExposed), Boolean(entry.isUnreadable)]);
  assert.deepEqual(await flags(next), [["GitHub", false, false], ["Stripe", true, false], ["Lost", false, true]]);
  assert.deepEqual([(await vault.reveal("p", next, id, "key")).value, (await vault.reveal("p", next, id, "hook")).value, textOf(await vault.readFile("p", next, id, "a.p8"))], ["Late-1", "h1", "File-1"]);
  const after = await vault.read("p");
  assert.deepEqual([after.entries.find((entry) => entry.id === lost).data, after.entries.find((entry) => entry.id === healthy).data], [lostBox, healthyBox]);
  for (const name of await fs.readdir(path.join(dataDir, "vault"))) if (!name.endsWith(".kept")) assert.equal((await fs.readFile(path.join(dataDir, "vault", name), "utf8")).includes(damagedBox), false, name);
  assert.deepEqual((await kept(next)).filter((record) => record.entryId === id && record.secrets.includes("key")), []);

  // The reminder survives an edit, a new password, a deletion and its restore, and another unlock.
  await vault.save("p", next, { id, service: "Stripe", values: { key: "v2" } });
  const { token: changed } = await vault.changePassword("p", next, PASSWORD, "another made up password");
  await vault.remove("p", changed, id);
  await vault.restoreKept("p", changed, (await kept(changed))[0].id);
  const { token: last } = await vault.unlock("p", "another made up password");
  assert.deepEqual((await flags(last)).find(([service]) => service === "Stripe"), ["Stripe", true, false]);
  await vault.dismissExposed("p", last, id);
  assert.deepEqual((await flags(last)).find(([service]) => service === "Stripe"), ["Stripe", false, false]);
  await vault.unlock("p", "another made up password");
  const events = await vault.history("p");
  assert.deepEqual(events.filter((event) => event.action === "recovered").map((event) => event.entries.map((entry) => entry.service)), [["Stripe"]]);
  assert.equal(JSON.stringify(events).includes("Late-1"), false);
});

test("a repair that cannot be written leaves the vault as it was, still opens it, and works the next time", async (t) => {
  const { vault, token } = await make(t);
  const { id } = await vault.save("p", token, { service: "Stripe", values: { key: "x" } });
  await damage(vault, id, { values: { key: "Late-1" } });
  const before = await fs.readFile(vault.file("p"), "utf8");
  const write = vault.write;
  vault.write = async () => { throw new Error("disk full"); };
  const { token: next } = await vault.unlock("p", PASSWORD);
  vault.write = write;
  assert.equal(await fs.readFile(vault.file("p"), "utf8"), before);
  assert.equal((await vault.entries("p", next))[0].isUnreadable, true);
  const { token: last } = await vault.unlock("p", PASSWORD);
  assert.equal((await vault.reveal("p", last, id, "key")).value, "Late-1");
});

test("an unreadable entry leaves only for good, only on request, and the others stay", async (t) => {
  const { vault, token, kept, blobs } = await make(t);
  const { id: healthy } = await vault.save("p", token, { service: "GitHub", values: { password: "gh" } });
  const { id } = await vault.save("p", token, { service: "Lost", values: { key: "v1" }, files: [file("a.p8", "File-1")] });
  await vault.save("p", token, { id, service: "Lost", values: { key: "v2" }, removeFiles: ["a.p8"] });
  await damage(vault, id, { values: { key: "v3" } }, crypto.randomBytes(32));
  const before = await fs.readFile(vault.file("p"), "utf8");
  await assert.rejects(vault.remove("p", token, id), status(422));
  assert.equal(await fs.readFile(vault.file("p"), "utf8"), before);
  await assert.rejects(vault.remove("p", "wrong", id, { permanent: true }), status(423));
  await vault.remove("p", token, id, { permanent: true });
  assert.deepEqual([(await vault.entries("p", token)).map((entry) => entry.service), await kept(), await blobs()], [["GitHub"], [], []]);
  assert.equal((await vault.history("p"))[0].action, "delete-permanent");
  assert.equal((await vault.reveal("p", token, healthy, "password")).value, "gh");
});

// The unlock has checked the former password, then waits for the change that is replacing it.
async function unlockDuringChange(vault, token, next) {
  const { write, masterKey } = vault;
  let checked = 0;
  let release;
  const bothChecked = new Promise((resolve) => { release = resolve; });
  vault.masterKey = async (...args) => { const key = await masterKey.apply(vault, args); checked += 1; if (checked === 2) release(); return key; };
  vault.write = async (...args) => { await bothChecked; return write.apply(vault, args); };
  const change = vault.changePassword("p", token, PASSWORD, next);
  const late = vault.unlock("p", PASSWORD).then((session) => ({ session }), (error) => ({ error }));
  const changed = await change;
  const { session, error } = await late;
  Object.assign(vault, { write, masterKey });
  return { changed, session, error };
}

for (const [what, prepare] of [
  ["a damaged entry", (vault, id) => damage(vault, id, { values: { key: "Late-1" } })],
  ["a value sent while locked", async (vault) => { vault.session = () => null; await vault.deposit("p", { service: "Stripe", values: { hook: "h1" } }); delete vault.session; }],
  ["both", async (vault, id) => { await damage(vault, id, { values: { key: "Late-1" } }); vault.session = () => null; await vault.deposit("p", { service: "Stripe", values: { hook: "h1" } }); delete vault.session; }],
  ["no inbox yet", async (vault) => { const stored = await vault.read("p"); delete stored.inbox; await vault.write("p", stored); }],
]) {
  test(`unlocking with the former password while it is being replaced writes nothing and opens nothing, with ${what}`, async (t) => {
    const { vault, token } = await make(t);
    const { id } = await vault.save("p", token, { service: "Stripe", values: { key: "Late-1" } });
    await prepare(vault, id);
    const { changed, session, error } = await unlockDuringChange(vault, token, "another made up password");
    assert.equal(session, undefined, "no session with a key that opens nothing");
    assert.equal(error.statusCode, 423);
    assert.equal((await vault.status("p", changed.token)).unlocked, true, "the session of the new password stays open");
    vault.lock("p");
    const { token: next } = await vault.unlock("p", "another made up password");
    assert.deepEqual((await vault.entries("p", next)).map((entry) => [entry.service, Boolean(entry.isUnreadable)]), [["Stripe", false]]);
    assert.equal((await vault.reveal("p", next, id, "key")).value, "Late-1");
    if (what.includes("sent") || what === "both") assert.equal((await vault.reveal("p", next, id, "hook")).value, "h1");
    vault.lock("p");
    await vault.deposit("p", { service: "GitHub", values: { key: "after" } });
    const { token: last } = await vault.unlock("p", "another made up password");
    assert.equal((await vault.entries("p", last)).length, 2, "the inbox still opens");
    assert.equal((await vault.read("p")).pending, undefined);
  });
}
