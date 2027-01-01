// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { agentToken } from "./agent-tokens.js";
import { ATLAS, startServer } from "./test-support/real-server.js";
import { VaultService } from "./vault.js";

// Made-up vaults only.
const PASSWORD = "a made up master password";
const DAY = 24 * 60 * 60_000;
const kdf = { N: 2 ** 10, r: 8, p: 1 };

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
