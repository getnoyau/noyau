// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import https from "node:https";
import path from "node:path";
import test from "node:test";
import { machines, put } from "../test-support/peer-machines.js";
import { migrateListenHost, readServerConfig, resolveServerConfig } from "../server-config.js";
import { syncGroup } from "./source-group.js";
import { standbyState } from "./member.js";

const timeout = { timeout: 180_000 };

/** A laptop copied to a desktop that may take over and a NAS that only keeps the copy. */
async function group(t) {
  const world = await machines(t);
  const laptop = await world.machine("laptop"), desktop = await world.machine("desktop"), nas = await world.machine("nas");
  const items = await world.fill(laptop);
  await world.pair(laptop, desktop);
  await world.pair(laptop, nas, "keep");
  await laptop.copy();
  return { world, laptop, desktop, nas, items };
}

const read = (box, file) => fs.readFile(path.join(box.home, file));

test("the active machine is killed: the desktop takes over with the same data, and the NAS follows without pairing again", timeout, async (t) => {
  const { laptop, desktop, nas, items } = await group(t);
  const first = await nas.group();
  assert.equal(first.epoch, 1);
  assert.equal(first.members.length, 3);
  await laptop.kill();

  const [offer] = await desktop.takeover.offers();
  assert.equal(offer.active, "laptop");
  const survey = await desktop.takeover.survey(offer.groupId);
  assert.equal(survey.active.answers, false);
  assert.equal(survey.copy.status, "complete");
  const certificate = await read(desktop, path.join("data", "tls", "server-cert.pem"));
  await desktop.takeover.start(offer.groupId);
  const { report, taken } = await desktop.restart();
  assert.equal(report.status, "restored");
  assert.deepEqual(report.failed, []);
  assert.equal(taken.status, "taken");
  assert.equal(desktop.hold.held(), true, "outgoing actions wait for the owner");

  const project = path.join(desktop.home, "code", "app");
  assert.deepEqual(JSON.parse(await read(desktop, "data/profiles.json")), { u1: { name: "Owner" } });
  assert.equal(JSON.parse(await read(desktop, "data/projects.json")).p1.rootPath, project);
  const session = JSON.parse(await read(desktop, "data/sessions.json")).s1;
  assert.equal(session.name, "Fix login");
  assert.ok(session.hibernatedAt, "asleep until someone writes to it");
  // Claude names a conversation folder after the project's path, which is under this machine's home now.
  const conversations = await fs.readdir(path.join(desktop.home, ".claude", "projects"));
  assert.deepEqual(await read(desktop, path.join(".claude", "projects", conversations[0], "conversation-123456.jsonl")), Buffer.from(items[".claude/projects/-app/conversation-123456.jsonl"]));
  for (const file of ["data/uploads/s1-1-abc.png", "code/app/notes.txt"]) assert.deepEqual(await read(desktop, file), Buffer.from(items[file]), file);
  assert.deepEqual(await read(desktop, path.join("data", "tls", "server-cert.pem")), certificate, "its own certificate stays");

  await desktop.copy();
  const list = await nas.group();
  assert.equal(list.epoch, 2);
  assert.equal(list.members.find((item) => item.id === list.activeId).name, "desktop");
  const copy = JSON.parse(await read(nas, "data/peers/keeper.json")).pairings[0];
  assert.equal(copy.sourceName, "laptop", "the same pairing, not a new one");
  assert.ok(Date.parse(copy.lastWriteAt) > 0);
  assert.equal((await desktop.source.saved()).destinations.length, 1, "the laptop is away: it has no copy yet");

  // The laptop comes back, with a change nobody received.
  await put(path.join(laptop.home, "code", "app", "notes.txt"), "written after the last copy\n");
  await laptop.restart();
  const standby = await standbyState(laptop.data);
  assert.equal(standby.by, "desktop");
  assert.equal(laptop.hold.held(), true);
  assert.deepEqual((await laptop.source.saved()).destinations, [], "it writes to nobody");
  assert.ok(standby.apart.files.some((item) => item.p === "notes.txt"), "the unsent change is listed");
  assert.equal(await fs.readFile(path.join(standby.apart.folder, "project-p1", "notes.txt"), "utf8"), "written after the last copy\n");
  assert.equal(await fs.readFile(path.join(laptop.home, "code", "app", "notes.txt"), "utf8"), "written after the last copy\n", "and left where it was");

  // It is given a copy like any standby, without a code to type.
  await desktop.copy();
  assert.equal((await desktop.source.saved()).destinations.length, 2);
  const [back] = await laptop.takeover.offers();
  assert.equal(back.active, "desktop");
  assert.equal(back.copy.status, "complete");
});

test("without a member's signature, the group's routes and a grouped copy answer nothing", timeout, async (t) => {
  const { nas } = await group(t);
  const list = await nas.group();
  const { repository } = list.members.find((item) => item.name === "nas");
  const status = (method, url, headers = {}, body = null) => new Promise((resolve, reject) => {
    const request = https.request({ host: "127.0.0.1", port: nas.port, method, path: url, rejectUnauthorized: false, headers: { ...headers, ...(body ? { "content-type": "application/json" } : {}) } }, (response) => { response.resume(); resolve(response.statusCode); });
    request.on("error", reject);
    request.end(body);
  });
  const forged = { "x-noyau-member": list.activeId, "x-noyau-signature": "A".repeat(86), "x-noyau-epoch": "1", "x-noyau-time": String(Date.now()) };
  for (const headers of [{}, forged]) {
    assert.equal(await status("GET", `/api/peer/v1/group/${list.groupId}/state`, headers), 403);
    assert.equal(await status("POST", `/api/peer/v1/group/${list.groupId}/repository`, headers, "{}"), 403);
    for (const url of [`/api/peer/v1/repositories/${repository}`, `/api/peer/v1/repositories/${repository}/member`]) assert.ok([401, 403].includes(await status("GET", url, headers)), url);
  }
  const unsigned = { ...list, version: list.version + 1, sig: "A".repeat(86) };
  assert.ok((await status("PUT", `/api/peer/v1/group/${list.groupId}/list`, {}, JSON.stringify({ lists: [unsigned] }))) >= 400);
  assert.deepEqual(await nas.group(), list);
});

test("a lower epoch is refused: the replaced machine cannot write over the new one", timeout, async (t) => {
  const { laptop, desktop, nas } = await group(t);
  const before = (await laptop.source.saved()).destinations.find((item) => item.name === "nas");
  laptop.cut = true;
  const [offer] = await desktop.takeover.offers();
  await desktop.takeover.start(offer.groupId);
  await desktop.restart();
  await desktop.copy();
  assert.equal(await standbyState(laptop.data), null, "cut off, it cannot know yet");

  // The network is back: its next write is refused, and it steps back.
  laptop.cut = false;
  assert.equal(await laptop.source.run(before.id), false);
  assert.equal((await laptop.source.saved()).destinations.find((item) => item.id === before.id).lastError.code, "superseded");
  await laptop.check;
  assert.equal((await standbyState(laptop.data)).by, "desktop");
  assert.equal(laptop.hold.held(), true);
  assert.equal((await nas.group()).epoch, 2);
});

test("a cut network then a reunion: only one machine stays active, without anyone pressing anything", timeout, async (t) => {
  const { laptop, desktop } = await group(t);
  laptop.cut = true;
  const [offer] = await desktop.takeover.offers();
  assert.equal((await desktop.takeover.survey(offer.groupId)).active.answers, false, "the screen warns: it cannot be told");
  await desktop.takeover.start(offer.groupId);
  await desktop.restart();
  laptop.cut = false;
  assert.equal(await laptop.member.check(), true);
  assert.equal(await desktop.member.check(), false);
  assert.equal(await standbyState(desktop.data), null);
  assert.equal((await laptop.group()).epoch, 2);
});

test("a machine that only keeps the copy cannot take over, and holds no key", timeout, async (t) => {
  const { nas } = await group(t);
  const list = await nas.group();
  const identity = await nas.member.identity();
  assert.deepEqual(Object.values(list.members.find((item) => item.id === identity.id).keys).length > 0, true);
  assert.throws(() => identity.unseal(Object.values(list.members.find((item) => item.id === identity.id).keys)[0]), "sealed to others only");
  assert.deepEqual(await nas.takeover.offers(), []);
  await assert.rejects(nas.takeover.start(list.groupId), { code: "role" });
});

test("a removed member is refused by the others", timeout, async (t) => {
  const { world, laptop, nas } = await group(t);
  const server = await world.machine("server");
  const pairing = await world.pair(laptop, server);
  await laptop.copy();
  server.cut = true;
  await laptop.source.unpair(pairing.id);
  assert.ok(!(await nas.group()).members.some((item) => item.name === "server"));
  server.cut = false;
  // It never heard of its removal and takes over on its own screen: nobody follows.
  const [offer] = await server.takeover.offers();
  await server.takeover.start(offer.groupId);
  await server.restart();
  await syncGroup(server.source);
  assert.equal((await nas.group()).epoch, 1);
  assert.equal(await laptop.member.check(), false);
});

test("a takeover interrupted midway leaves the old data, never a mix, and the epoch does not move", timeout, async (t) => {
  const { desktop, nas } = await group(t);
  await put(path.join(desktop.data, "projects.json"), "{\"own\":{\"name\":\"Desktop's own\"}}");
  const [offer] = await desktop.takeover.offers();
  await desktop.takeover.start(offer.groupId);
  let steps = 0;
  const { report, taken } = await desktop.restart({ step: () => { if (++steps === 6) throw new Error("power cut"); } });
  assert.ok(steps >= 6, "the restore was under way");
  assert.equal(report.status, "unchanged");
  assert.equal(taken.status, "unchanged");
  assert.deepEqual(JSON.parse(await read(desktop, "data/projects.json")), { own: { name: "Desktop's own" } });
  await assert.rejects(read(desktop, "code/app/notes.txt"), { code: "ENOENT" });
  assert.equal((await nas.group()).epoch, 1);
  assert.equal((await desktop.group()).epoch, 1);
});

test("pairings made before there were groups join one on the owner's word", timeout, async (t) => {
  const world = await machines(t);
  const laptop = await world.machine("laptop"), nas = await world.machine("nas");
  await world.pair(laptop, nas, "keep");
  assert.equal((await laptop.source.status()).group, null);
  await laptop.formGroup();
  const status = await laptop.source.status();
  assert.equal(status.group.active, true);
  assert.equal(status.destinations[0].grouped, true);
  await laptop.copy();
  assert.equal((await nas.group()).members.length, 2);
});

test("a takeover leaves each machine its own listen address: it neither opens to the network nor loses its owner's", timeout, async (t) => {
  for (const [name, mine, theirs, host] of [
    ["a new install keeps to itself", { "listen-host-fresh-install.json": { host: "127.0.0.1" } }, { "server.json": { host: "0.0.0.0" }, "listen-host-migration.json": { host: "0.0.0.0" } }, "127.0.0.1"],
    ["an address chosen here stays", { "server.json": { host: "0.0.0.0" }, "listen-host-migration.json": { host: "0.0.0.0" } }, { "listen-host-fresh-install.json": { host: "127.0.0.1" } }, "0.0.0.0"],
  ]) {
    await t.test(name, async (t) => {
      const { laptop, desktop } = await group(t);
      for (const [box, files] of [[laptop, theirs], [desktop, mine]]) for (const [file, value] of Object.entries(files)) await put(path.join(box.home, "data", file), JSON.stringify(value));
      await put(path.join(desktop.home, "data", "instance-id"), "desktop");
      await laptop.copy();
      await laptop.kill();
      const [offer] = await desktop.takeover.offers();
      await desktop.takeover.start(offer.groupId);
      assert.equal((await desktop.restart()).report.status, "restored");
      const data = path.join(desktop.home, "data");
      assert.equal(await migrateListenHost(data, { env: {} }), false);
      assert.equal(resolveServerConfig({ file: await readServerConfig(data), env: {} }).host, host);
      for (const file of ["server.json", "listen-host-fresh-install.json", "listen-host-migration.json"]) {
        const kept = await fs.readFile(path.join(data, file), "utf8").then(JSON.parse, () => undefined);
        assert.deepEqual(kept, mine[file], file);
      }
    });
  }
});
