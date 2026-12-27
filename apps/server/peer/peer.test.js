// SPDX-License-Identifier: AGPL-3.0-only
// Pairing and the paired store over a real HTTPS server on loopback, with a made-up certificate.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { newRecoveryKey } from "../backup/format.js";
import { Repository } from "../backup/repository.js";
import { certificatePin } from "../runner-routes.js";
import { ensureLocalTls } from "../local-tls.js";
import { storeContract } from "../test-support/store-contract.js";
import { PinnedAgent, peerError, peerRequest } from "./client.js";
import { PeerKeeper } from "./keeper.js";
import { peerKeeperRoutes } from "./keeper-routes.js";
import { comparisonCode, envelopeKey, generateKeyPair, open, randomNonce, seal, transcriptHash, verifyCommitment } from "./protocol.js";
import { PeerStore } from "./peer-store.js";

const MB = 1024 * 1024;

async function certificate(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-peer-tls-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const env = {};
  await ensureLocalTls(dir, env);
  const [cert, key] = await Promise.all([fs.readFile(env.NOYAU_TLS_CERT, "utf8"), fs.readFile(env.NOYAU_TLS_KEY, "utf8")]);
  return { cert, key, pin: certificatePin(cert).replace("sha256//", "") };
}

async function keeperServer(t, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-keeper-"));
  const tlsFiles = await certificate(t);
  const keeper = new PeerKeeper({ dataDir: dir, instanceId: "keeper-instance", name: "Keeper", spki: async () => tlsFiles.pin, freeBytes: async () => 100_000 * MB, ...options });
  const app = express();
  app.use(peerKeeperRoutes({ keeper, address: (request) => request.socket.remoteAddress, allowLoopback: true }));
  const server = https.createServer(tlsFiles, app);
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(async () => { server.closeAllConnections(); server.close(); await fs.rm(dir, { recursive: true, force: true }); });
  return { keeper, dir, pin: tlsFiles.pin, address: { host: "127.0.0.1", port: server.address().port }, server };
}

/** The source's side of the pairing steps, as a person goes through them. */
async function pair(f, { role = "keep", keeperDigits = (code) => code.slice(0, 6), sourceId = "source-instance" } = {}) {
  const agent = new PinnedAgent();
  const post = async (step, body) => {
    const response = await peerRequest(agent, f.address, "POST", `/api/peer/v1/pair/${step}`, { headers: { "content-type": "application/json" }, body: Buffer.from(JSON.stringify(body)) });
    if (response.status !== 200) throw peerError(response.status, response.body);
    return JSON.parse(response.body.toString("utf8"));
  };
  const keys = await generateKeyPair();
  const start = await post("start", { sourceKey: keys.publicKey, sourceId, sourceName: "Source", role });
  const sourceNonce = randomNonce();
  const { keeperNonce } = await post("reveal", { pairingId: start.pairingId, sourceNonce });
  const terms = { spki: agent.seen, sourceKey: keys.publicKey, keeperKey: start.keeperKey, role, sourceId, sourceName: "Source", keeperId: start.keeperId, keeperName: start.keeperName };
  assert.equal(verifyCommitment({ commitment: start.commitment, keeperNonce, ...terms }), true);
  const code = comparisonCode({ sourceNonce, keeperNonce, ...terms });
  const key = await envelopeKey({ privateKey: keys.privateKey, peerKey: start.keeperKey, transcript: transcriptHash({ pairingId: start.pairingId, sourceNonce, keeperNonce, ...terms }) });
  const proof = await seal(key, { confirmed: true });
  assert.equal((await post("complete", { pairingId: start.pairingId, proof })).state, "waiting", "no token before the keeper's owner confirms");
  assert.equal(f.keeper.windowStatus().request.code, code.slice(6), "the keeper's screen never holds the half it asks for");
  f.keeper.confirm({ pairingId: start.pairingId, digits: keeperDigits(code) });
  const done = await post("complete", { pairingId: start.pairingId, proof });
  const sealed = await open(key, done.envelope);
  return { ...sealed, pin: agent.seen, code };
}

/** A disk that takes its time for every file. */
const slowly = (keeper, ms) => {
  const open = keeper.store.bind(keeper);
  keeper.store = (pairing) => { const store = open(pairing), get = store.get.bind(store); store.get = async (name) => { await new Promise((done) => setTimeout(done, ms)); return get(name); }; return store; };
};

const storeFor = (f, paired, extra = {}) => {
  const store = new PeerStore({ addresses: [f.address], pin: paired.pin, repository: paired.repository, token: paired.token, ...extra });
  return store;
};

async function paired(t, options = {}, how = {}) {
  const f = await keeperServer(t, options);
  await f.keeper.openWindow();
  return { ...f, paired: await pair(f, how) };
}

test("a paired Noyau is a store, checked by re-reading its disk", async (t) => {
  const f = await paired(t);
  const ledger = {};
  const store = storeFor(f, f.paired, { ledger });
  t.after(() => store.close());
  await storeContract(store, () => storeFor(f, f.paired, { ledger }));
  assert.deepEqual(await store.verify(), []);
  const name = Object.keys(ledger).find((item) => item.startsWith("packs/"));
  const [record] = await f.keeper.pairings();
  await fs.appendFile(path.join(record.root, name), "x");
  assert.deepEqual(await store.verify(), [name]);
});

test("the token is stored hashed, opens one repository and nothing after it is revoked", async (t) => {
  const f = await paired(t);
  assert.ok(!(await fs.readFile(f.keeper.file(), "utf8")).includes(f.paired.token));
  const store = storeFor(f, f.paired);
  t.after(() => store.close());
  await store.put("snapshots/one", "x");
  await assert.rejects(storeFor(f, { ...f.paired, repository: "0".repeat(24) }).list("snapshots"), { code: "other-repository" });
  await assert.rejects(storeFor(f, { ...f.paired, token: crypto.randomBytes(32).toString("base64url") }).list("snapshots"), { code: "revoked" });
  await f.keeper.revoke(f.paired.repository);
  await assert.rejects(store.put("snapshots/two", "x"), { code: "revoked" });
  await assert.rejects(store.get("snapshots/one"), { code: "revoked" });
});

test("a wrong half of the code closes the window, and no window means no pairing", async (t) => {
  const f = await keeperServer(t);
  await assert.rejects(pair(f), { code: "closed" });
  await f.keeper.openWindow();
  await assert.rejects(pair(f, { keeperDigits: (code) => String((Number(code.slice(0, 3)) + 1) % 1000).padStart(3, "0") }), { code: "wrong-digits" });
  assert.equal(f.keeper.windowStatus().open, false);
  assert.deepEqual(await f.keeper.pairings(), []);
  await assert.rejects(pair(f), { code: "closed" });
});

test("without the source's sealed confirmation the keeper gives no token", async (t) => {
  const f = await keeperServer(t);
  await f.keeper.openWindow();
  const keys = await generateKeyPair();
  const start = await f.keeper.start({ sourceKey: keys.publicKey, sourceId: "source-instance", sourceName: "Source", role: "keep" });
  await f.keeper.reveal({ pairingId: start.pairingId, sourceNonce: randomNonce() });
  const [request] = [f.keeper.window.request];
  f.keeper.confirm({ pairingId: start.pairingId, digits: request.code.slice(0, 6) });
  await assert.rejects(f.keeper.complete({ pairingId: start.pairingId, proof: { iv: "AAAAAAAAAAAAAAAA", data: "AAAA" } }), { code: "bad-proof" });
  assert.deepEqual(await f.keeper.pairings(), []);
  assert.equal(f.keeper.windowStatus().open, false);
});

test("an expired window and a second request are refused", async (t) => {
  let now = Date.now();
  const f = await keeperServer(t, { now: () => now });
  await f.keeper.openWindow();
  const request = { sourceKey: (await generateKeyPair()).publicKey, sourceId: "source-instance", sourceName: "Source", role: "keep" };
  await f.keeper.start(request);
  await assert.rejects(f.keeper.start(request), { code: "closed" });
  now += 6 * 60_000;
  await f.keeper.openWindow();
  now += 6 * 60_000;
  await assert.rejects(f.keeper.start(request), { code: "closed" });
});

test("another certificate than the pinned one receives nothing", async (t) => {
  const f = await paired(t);
  const other = await keeperServer(t);
  let asked = 0;
  other.server.on("request", () => { asked += 1; });
  const store = new PeerStore({ addresses: [other.address], pin: f.paired.pin, repository: f.paired.repository, token: f.paired.token });
  t.after(() => store.close());
  await assert.rejects(store.put("snapshots/one", "x"), { code: "certificate-changed" });
  assert.equal(asked, 0);
});

test("a public address is never dialled", async (t) => {
  const store = new PeerStore({ addresses: [{ host: "203.0.113.5", port: 443 }], pin: "x", repository: "r", token: "t".repeat(43) });
  t.after(() => store.close());
  await assert.rejects(store.list("snapshots"), { code: "not-lan" });
});

test("names outside the repository layout never become a path", async (t) => {
  const f = await paired(t);
  const store = storeFor(f, f.paired);
  t.after(() => store.close());
  for (const name of ["../keeper.json", "snapshots/../../x", "packs/aa/bb", "snapshots/a/b", "/etc/passwd", "lock"]) {
    await assert.rejects(store.put(name, "x"), { code: "bad-name" }, name);
    await assert.rejects(store.get(name), { code: "bad-name" }, name);
  }
  await assert.rejects(store.list(".."), { code: "bad-name" });
});

test("over quota, a full disk and a wrong hash leave nothing behind", async (t) => {
  let free = 100_000 * MB;
  const f = await keeperServer(t, { freeBytes: async () => free });
  await f.keeper.openWindow({ quotaBytes: 1000 });
  const result = await pair(f);
  const store = storeFor(f, result);
  t.after(() => store.close());
  await store.put("snapshots/small", "x".repeat(600));
  await assert.rejects(store.put("snapshots/more", "x".repeat(600)), { code: "over-quota" });
  free = 2048 * MB;
  await assert.rejects(store.put("snapshots/full", "x".repeat(10)), { code: "disk-full" });
  free = 100_000 * MB;
  const response = await store.call("PUT", "/object", { query: { name: "snapshots/forged" }, body: Buffer.from("abc"), headers: { "x-noyau-sha256": "0".repeat(64) } });
  assert.equal(response.status, 400);
  assert.deepEqual(await store.list("snapshots"), ["small"]);
  const [record] = await f.keeper.pairings();
  assert.deepEqual(await fs.readdir(path.join(record.root, "snapshots")), ["small"]);
  // Deleting frees the quota again.
  await store.delete("snapshots/small");
  await store.put("snapshots/more", "x".repeat(600));
});

test("less than 2 GB free refuses the pairing before it starts", async (t) => {
  const f = await keeperServer(t, { freeBytes: async () => 1500 * MB });
  await assert.rejects(f.keeper.openWindow(), { code: "disk-full", statusCode: 507 });
  assert.equal(f.keeper.windowStatus().open, false);
});

test("an older active machine can no longer write", async (t) => {
  const f = await paired(t);
  const newer = storeFor(f, f.paired, { epoch: 3 }), older = storeFor(f, f.paired, { epoch: 2 });
  t.after(() => { newer.close(); older.close(); });
  await newer.put("snapshots/new", "x");
  await assert.rejects(older.put("snapshots/old", "x"), { code: "superseded" });
  assert.deepEqual(await older.list("snapshots"), ["new"]);
});

test("only a takeover pairing takes the repository key", async (t) => {
  const keep = await paired(t);
  const store = storeFor(keep, keep.paired);
  t.after(() => store.close());
  await assert.rejects(store.ok("PUT", "/key", { json: { key: crypto.randomBytes(32).toString("base64") } }), { code: "role" });
  await assert.rejects(fs.stat(path.join(keep.dir, "peers", "keys", keep.paired.repository)), { code: "ENOENT" });
});

test("a receiver restarted keeps its pairing and its objects", async (t) => {
  const f = await paired(t);
  const store = storeFor(f, f.paired);
  t.after(() => store.close());
  await store.put("snapshots/kept", "x");
  const again = new PeerKeeper({ dataDir: f.dir, instanceId: "keeper-instance", name: "Keeper", spki: async () => f.pin, freeBytes: async () => 100_000 * MB });
  const pairing = await again.authenticate(f.paired.token, f.paired.repository);
  assert.deepEqual(await again.list(pairing, "snapshots"), ["kept"]);
});

test("checking a large copy on a slow disk answers in pieces, each in time", async (t) => {
  const f = await paired(t, { limits: { hashMs: 100 } });
  const store = storeFor(f, f.paired, { timeoutMs: 400 });
  t.after(() => store.close());
  for (let i = 0; i < 20; i += 1) await store.put(`snapshots/n${i}`, `x${i}`);
  slowly(f.keeper, 50);
  assert.deepEqual(await store.verify(null), []);
});

test("each screen shows six of the twelve digits", async (t) => {
  const f = await keeperServer(t);
  await f.keeper.openWindow();
  const { code } = await pair(f, { keeperDigits: (value) => value.slice(0, 6) });
  assert.match(code, /^\d{12}$/);
});

test("an empty ledger never passes as verified", async (t) => {
  const f = await paired(t);
  const store = storeFor(f, f.paired);
  t.after(() => store.close());
  const repository = await Repository.create(store, {});
  await repository.add(crypto.randomBytes(64 * 1024));
  await repository.flush();
  const [record] = await f.keeper.pairings();
  const [shard] = await fs.readdir(path.join(record.root, "packs"));
  const [pack] = await fs.readdir(path.join(record.root, "packs", shard));
  const file = path.join(record.root, "packs", shard, pack);
  const bytes = await fs.readFile(file);
  bytes[bytes.length - 1] ^= 1;
  await fs.writeFile(file, bytes);
  store.ledger = {};
  assert.notDeepEqual(await repository.checkByHash({ all: true, sample: 0 }), []);
});

test("what a crashed receiver left half written is removed and not counted", async (t) => {
  const f = await paired(t);
  const [record] = await f.keeper.pairings();
  const part = path.join(record.root, "snapshots", "lost.1234abcd.part");
  await fs.mkdir(path.dirname(part), { recursive: true });
  await fs.writeFile(part, "x".repeat(500));
  await fs.utimes(part, new Date(0), new Date(0));
  assert.equal((await f.keeper.used(record)).bytes, 0);
  await assert.rejects(fs.stat(part), { code: "ENOENT" });
});

test("a copy on a disk that is not connected is not forgotten", async (t) => {
  const disk = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-disk-")));
  t.after(() => Promise.all([disk, `${disk}-unplugged`].map((dir) => fs.rm(dir, { recursive: true, force: true }))));
  const f = await keeperServer(t);
  await f.keeper.openWindow({ folder: disk });
  const result = await pair(f);
  await fs.rename(disk, `${disk}-unplugged`);
  await assert.rejects(f.keeper.deleteCopy(result.repository), { code: "folder-missing" });
  assert.equal((await f.keeper.pairings()).length, 1);
  await fs.rename(`${disk}-unplugged`, disk);
  await f.keeper.deleteCopy(result.repository);
  assert.deepEqual(await f.keeper.pairings(), []);
});

test("what the check reads as damaged is set aside", async (t) => {
  const f = await paired(t);
  const store = storeFor(f, f.paired);
  t.after(() => store.close());
  const repository = await Repository.create(store, { key: crypto.randomBytes(32), recoveryKey: newRecoveryKey() });
  const name = await repository.writeSnapshot({ createdAt: new Date().toISOString() });
  const [record] = await f.keeper.pairings();
  await fs.writeFile(path.join(record.root, "snapshots", name), "not what was sent");
  store.ledger = {};
  await repository.forget(await repository.checkByHash({ all: true, sample: 0 }));
  assert.deepEqual(await repository.listSnapshots(), []);
});

test("any number of pairings, and the space promised to them never exceeds the disk", async (t) => {
  const free = 400_000 * MB;
  const f = await keeperServer(t, { freeBytes: async () => free });
  const granted = [];
  for (let i = 1; i <= 8; i += 1) {
    await f.keeper.openWindow();
    await pair(f, { sourceId: `source-${i}` });
    granted.push((await f.keeper.pairings()).at(-1).quotaBytes);
  }
  const total = () => granted.reduce((sum, value) => sum + value, 0);
  assert.ok(total() <= free - 2048 * MB, `${total() / MB} MB promised`);
  // Asking for more than is left gets what is left, then nothing.
  await f.keeper.openWindow({ quotaBytes: 100_000 * MB });
  await pair(f, { sourceId: "source-9" });
  granted.push((await f.keeper.pairings()).at(-1).quotaBytes);
  assert.ok(total() <= free - 2048 * MB);
  await assert.rejects(f.keeper.openWindow(), { code: "space-promised", statusCode: 507 });
  // The owner gives one copy less, and another machine can be paired again.
  const [first, second] = await f.keeper.pairings();
  await assert.rejects(f.keeper.setQuota(second.id, second.quotaBytes + 1024 * MB), { code: "space-promised" });
  await f.keeper.setQuota(first.id, 1024 * MB);
  await f.keeper.openWindow();
});
