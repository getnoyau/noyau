// SPDX-License-Identifier: AGPL-3.0-only
// The wired server: who may manage pairings, and what the public side answers when nothing is open.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { applyRestore } from "../backup/apply.js";
import { Repository } from "../backup/repository.js";
import { describeSnapshot, stage } from "../backup/restore.js";
import { hasTmux, request, startServer } from "../test-support/real-server.js";

test("pairings are the signed-in owner's alone, and the public side says nothing without a window", { skip: !hasTmux, timeout: 120_000 }, async (t) => {
  const server = await startServer(t);
  const master = await request(server.port, server.master, "GET", "/api/peers");
  assert.equal(master.status, 403, "not the machine key, which agents can read");
  await server.alex("POST", "/api/profiles/alex/password", { json: { password: "motdepasse-test-1" } });
  const session = await request(server.port, null, "POST", "/api/auth", { json: { profileId: "alex", password: "motdepasse-test-1" } });
  const owner = server.anyone(session.data.token);
  const status = await owner("GET", "/api/peers");
  assert.equal(status.status, 200);
  assert.deepEqual([status.data.destinations, status.data.received, status.data.window.open], [[], [], false]);
  assert.equal((await server.sam("GET", "/api/peers")).status, 403);
  const open = await request(server.port, null, "POST", "/api/peer/v1/pair/start", { json: { role: "keep" } });
  assert.equal(open.status, 403);
  const stranger = await request(server.port, null, "GET", "/api/peer/v1/repositories/abc/list?dir=index", { headers: { authorization: `Noyau-Peer ${"x".repeat(43)}` } });
  assert.ok([401, 403].includes(stranger.status), String(stranger.status));
});

async function signedIn(server) {
  await server.alex("POST", "/api/profiles/alex/password", { json: { password: "motdepasse-test-1" } });
  const session = await request(server.port, null, "POST", "/api/auth", { json: { profileId: "alex", password: "motdepasse-test-1" } });
  const owner = server.anyone(session.data.token);
  return async (method, url, json) => {
    const answer = await owner(method, `/api/peers${url}`, json ? { json } : undefined);
    assert.equal(answer.status, 200, `${method} ${url}: ${JSON.stringify(answer.data)}`);
    return answer.data;
  };
}

async function bytes(dir) {
  let total = 0;
  for (const entry of await fs.readdir(dir, { withFileTypes: true, recursive: true })) if (entry.isFile()) total += (await fs.stat(path.join(entry.parentPath, entry.name))).size;
  return total;
}

test("two real servers: pair, copy, change, copy again, restore elsewhere and compare", { skip: !hasTmux, timeout: 240_000 }, async (t) => {
  const env = { NOYAU_TEST_PAIRING_LOOPBACK: "1" };
  const [keeperServer, sourceServer] = [await startServer(t, { env }), await startServer(t, { env })];
  const [keeper, source] = [await signedIn(keeperServer), await signedIn(sourceServer)];
  const write = async (relative, content) => {
    const file = path.join(sourceServer.data, relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content);
  };
  await write("conversation-history/a.jsonl", '{"n":1}\n');
  await write("uploads/a-1-abc.png", crypto.randomBytes(2 * 1024 * 1024));

  await keeper("POST", "/window", {});
  const started = await source("POST", "/pair/start", { address: `127.0.0.1:${keeperServer.port}`, role: "keep" });
  const asked = (await keeper("GET", "")).window.request;
  await keeper("POST", "/window/confirm", { pairingId: asked.id, digits: started.pairing.code });
  const { pairing } = await source("POST", "/pair/confirm", { digits: asked.code });
  await source("POST", "/pair/activate", { confirmation: pairing.recoveryKey.split("-")[pairing.askGroup - 1] });

  const settled = async (after = "") => {
    // Told on failure: progress set means a copy hangs, queued that it never started, neither that the request was lost.
    let seen = null;
    for (const deadline = Date.now() + 90_000; Date.now() < deadline; await new Promise((done) => setTimeout(done, 200))) {
      const status = await source("GET", "");
      const [destination] = status.destinations;
      if (!status.progress && destination.lastRunAt > after) return destination;
      const { progress, queued, lastRunAt, lastError, paused, stopped } = destination;
      seen = { after, waiting: status.waiting, progress, queued, lastRunAt, lastError, paused, stopped };
    }
    throw new Error(`the copy did not finish: ${JSON.stringify(seen)}`);
  };
  const first = await settled();
  assert.equal(first.lastError, null);
  assert.equal(first.last.status, "complete");
  const received = path.join(keeperServer.data, "peers", "received");
  const before = await bytes(received);
  assert.ok(before > 2 * 1024 * 1024);

  await write("conversation-history/a.jsonl", '{"n":1}\n{"n":2}\n');
  await source("POST", `/destinations/${first.id}/run`, {});
  const second = await settled(first.lastRunAt);
  assert.equal(second.lastError, null);
  assert.ok(await bytes(received) - before < 500_000, "the unchanged upload did not travel again");

  const root = (await keeper("GET", "")).received[0].folder;
  const repository = await Repository.open(root, { recoveryKey: pairing.recoveryKey });
  const latest = (await repository.readAll()).snapshots.sort((a, b) => a.manifest.createdAt.localeCompare(b.manifest.createdAt)).at(-1);
  const home = path.join(sourceServer.dir, "elsewhere");
  const target = { home, dataDir: path.join(home, "data"), workspaceRoot: path.join(home, "code") };
  await fs.mkdir(target.dataDir, { recursive: true });
  await stage(repository, await describeSnapshot(repository, latest.name), { type: "all" }, target, { signIns: true });
  assert.deepEqual((await applyRestore(target.dataDir, { home })).failed, []);
  for (const name of ["conversation-history/a.jsonl", "uploads/a-1-abc.png"]) {
    assert.deepEqual(await fs.readFile(path.join(target.dataDir, name)), await fs.readFile(path.join(sourceServer.data, name)), name);
  }
  // A restore writes JSON files back in its own layout: same content.
  for (const name of ["projects.json", "sessions.json"]) {
    const [restored, original] = await Promise.all([target.dataDir, sourceServer.data].map(async (dir) => JSON.parse(await fs.readFile(path.join(dir, name), "utf8"))));
    assert.deepEqual(Object.keys(restored).sort(), Object.keys(original).sort(), name);
  }
});

test("a real server is stopped and another takes over, then the first comes back on standby", { skip: !hasTmux, timeout: 300_000 }, async (t) => {
  const env = { NOYAU_TEST_PAIRING_LOOPBACK: "1" };
  const [active, other] = [await startServer(t, { env }), await startServer(t, { env })];
  const [first, second] = [await signedIn(active), await signedIn(other)];
  await fs.mkdir(path.join(active.data, "uploads"), { recursive: true });
  await fs.writeFile(path.join(active.data, "uploads", "a-1-abc.png"), crypto.randomBytes(512 * 1024));
  await fs.writeFile(path.join(active.data, "projects.json"), JSON.stringify({ "project-kept-cccccc": { name: "Kept", profileId: "alex", sharing: { mode: "private", users: [] } } }));

  // The owner's phone, signed in on the first machine only.
  const phone = (await request(active.port, null, "POST", "/api/auth", { json: { profileId: "alex", password: "motdepasse-test-1" } })).data.token;
  await second("POST", "/window", {});
  const started = await first("POST", "/pair/start", { address: `127.0.0.1:${other.port}`, role: "takeover", consent: true });
  const asked = (await second("GET", "")).window.request;
  await second("POST", "/window/confirm", { pairingId: asked.id, digits: started.pairing.code });
  const { pairing } = await first("POST", "/pair/confirm", { digits: asked.code });
  await first("POST", "/pair/activate", { confirmation: pairing.recoveryKey.split("-")[pairing.askGroup - 1] });
  const offered = await eventually(async () => (await second("GET", "")).offers[0]?.copy && (await second("GET", "")).offers[0]);
  await active.stop();

  const survey = await second("GET", `/takeover/${offered.groupId}`);
  assert.equal(survey.active.answers, false);
  const unconfirmed = await other.anyone((await request(other.port, null, "POST", "/api/auth", { json: { profileId: "alex", password: "motdepasse-test-1" } })).data.token)("POST", `/api/peers/takeover/${offered.groupId}`, { json: {} });
  assert.equal(unconfirmed.status, 400, "never without the owner saying so");
  assert.equal((await request(other.port, other.master, "POST", `/api/peers/takeover/${offered.groupId}`, { json: { confirm: true } })).status, 403, "not the machine key");
  const staged = await second("POST", `/takeover/${offered.groupId}`, { confirm: true });
  assert.equal(staged.restarting, false, "a test server never restarts itself");
  await other.stop();
  await other.start();

  const after = await signedIn(other);
  const status = await after("GET", "");
  assert.equal(status.takeover.status, "taken");
  assert.equal(status.group.active, true);
  assert.equal(status.group.epoch, 2);
  assert.deepEqual(await fs.readFile(path.join(other.data, "uploads", "a-1-abc.png")), await fs.readFile(path.join(active.data, "uploads", "a-1-abc.png")));
  assert.ok(JSON.parse(await fs.readFile(path.join(other.data, "projects.json"), "utf8"))["project-kept-cccccc"]);

  // Its sign-in came with the data: the machine that took over accepts it and says it is the active one.
  const [seen] = (await request(other.port, phone, "GET", "/api/peers/members")).data.groups;
  assert.deepEqual([seen.self === seen.activeId, seen.standby, seen.epoch], [true, false, 2]);

  await active.start();
  const back = await signedIn(active);
  assert.equal((await back("GET", "/members")).groups[0].standby, true);
  const standby = await back("GET", "");
  assert.equal(standby.standby.by.length > 0, true);
  assert.deepEqual(standby.destinations, []);
  const session = await request(active.port, null, "POST", "/api/auth", { json: { profileId: "alex", password: "motdepasse-test-1" } });
  const resumed = await request(active.port, session.data.token, "POST", "/api/backups/resume-outgoing", { json: {} });
  assert.equal(resumed.status, 409, "outgoing actions stay stopped on a replaced machine");
  const written = () => request(active.port, active.master, "POST", "/api/sessions/none/message", { json: { text: "go" } });
  assert.equal((await written()).data.code, "standby", "no program writes to an agent here");
  await back("POST", "/standby/open", {});
  assert.equal((await written()).data.code, "standby", "nor after the owner chose to work here");
  // The new active machine gives it a copy, without a code to type.
  await eventually(async () => (await after("GET", "")).destinations.some((item) => item.last?.status), 150_000);
});

test("a takeover that cannot be concluded does not stop Noyau: it starts held and says why", { skip: !hasTmux, timeout: 300_000 }, async (t) => {
  const server = await startServer(t);
  await server.stop();
  // Data put in place by a takeover (the hold names its copy) that then fails: its group is not to be found.
  const at = new Date(Date.now() - 1000).toISOString();
  await fs.mkdir(path.join(server.data, "peers"), { recursive: true });
  await fs.writeFile(path.join(server.data, "peers", "takeover.json"), JSON.stringify({ groupId: "group-nowhere", epoch: 1, snapshot: "the-copy", at, from: { memberId: "x", epoch: 1, number: 1 } }));
  await fs.writeFile(path.join(server.data, "outgoing-hold.json"), JSON.stringify({ since: new Date().toISOString(), snapshot: "the-copy" }));
  await server.start();
  const owner = await signedIn(server);
  const status = await owner("GET", "");
  assert.equal(status.takeover.status, "failed", JSON.stringify([status.takeover, await fs.readFile(path.join(server.data, "outgoing-hold.json"), "utf8").catch((e) => e.code)]));
  assert.ok(status.takeover.reason);
  const session = (await request(server.port, null, "POST", "/api/auth", { json: { profileId: "alex", password: "motdepasse-test-1" } })).data.token;
  assert.equal((await request(server.port, session, "POST", "/api/backups/resume-outgoing", { json: {} })).status, 409, "held until the takeover is concluded");
  assert.equal((await owner("POST", "/takeover-retry", {})).restarting, false);
  // Tried again at the next start, and still there to be said.
  await server.stop();
  await server.start();
  assert.equal((await (await signedIn(server))("GET", "")).takeover.status, "failed");
});

async function eventually(check, ms = 90_000) {
  for (const deadline = Date.now() + ms; Date.now() < deadline; await new Promise((done) => setTimeout(done, 500))) {
    const value = await check();
    if (value) return value;
  }
  throw new Error("not in time");
}

test("one real server copied to three others at once, and each copy restores", { skip: !hasTmux, timeout: 300_000 }, async (t) => {
  const env = { NOYAU_TEST_PAIRING_LOOPBACK: "1" };
  const servers = [];
  for (let i = 0; i < 4; i += 1) servers.push(await startServer(t, { env }));
  const [sourceServer, ...keeperServers] = servers;
  const source = await signedIn(sourceServer);
  await fs.mkdir(path.join(sourceServer.data, "uploads"), { recursive: true });
  await fs.writeFile(path.join(sourceServer.data, "uploads", "a-1-abc.png"), crypto.randomBytes(1024 * 1024));
  const pairings = [];
  for (const keeperServer of keeperServers) {
    const keeper = await signedIn(keeperServer);
    await keeper("POST", "/window", {});
    const started = await source("POST", "/pair/start", { address: `127.0.0.1:${keeperServer.port}`, role: "keep" });
    const asked = (await keeper("GET", "")).window.request;
    await keeper("POST", "/window/confirm", { pairingId: asked.id, digits: started.pairing.code });
    const { pairing } = await source("POST", "/pair/confirm", { digits: asked.code });
    await source("POST", "/pair/activate", { confirmation: pairing.recoveryKey.split("-")[pairing.askGroup - 1] });
    pairings.push({ keeper, recoveryKey: pairing.recoveryKey });
  }
  for (const deadline = Date.now() + 180_000; ; await new Promise((done) => setTimeout(done, 300))) {
    const { destinations } = await source("GET", "");
    if (destinations.length === 3 && destinations.every((item) => item.last && !item.progress)) break;
    assert.ok(Date.now() < deadline, JSON.stringify(destinations.map((item) => [item.lastError, item.queued])));
  }
  for (const [index, { keeper, recoveryKey }] of pairings.entries()) {
    const repository = await Repository.open((await keeper("GET", "")).received[0].folder, { recoveryKey });
    const latest = (await repository.readAll()).snapshots.sort((a, b) => a.manifest.createdAt.localeCompare(b.manifest.createdAt)).at(-1);
    const home = path.join(sourceServer.dir, `elsewhere-${index}`);
    const target = { home, dataDir: path.join(home, "data"), workspaceRoot: path.join(home, "code") };
    await fs.mkdir(target.dataDir, { recursive: true });
    await stage(repository, await describeSnapshot(repository, latest.name), { type: "all" }, target, { signIns: true });
    assert.deepEqual((await applyRestore(target.dataDir, { home })).failed, []);
    assert.deepEqual(await fs.readFile(path.join(target.dataDir, "uploads", "a-1-abc.png")), await fs.readFile(path.join(sourceServer.data, "uploads", "a-1-abc.png")));
  }
});
