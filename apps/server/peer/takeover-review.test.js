// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import https from "node:https";
import path from "node:path";
import test from "node:test";
import { machines, put } from "../test-support/peer-machines.js";
import { keepApart } from "./apart.js";
import { pickCopies } from "./copies.js";
import { memberOf } from "./group.js";
import { standbyRefusal, standbyState } from "./member.js";
import { bodyHash, proofHeaders } from "./signed.js";
import { syncGroup } from "./source-group.js";

const timeout = { timeout: 240_000 };

async function group(t, { server = false } = {}) {
  const world = await machines(t);
  const laptop = await world.machine("laptop"), desktop = await world.machine("desktop"), nas = await world.machine("nas");
  const items = await world.fill(laptop);
  const boxes = { world, laptop, desktop, nas, items };
  await world.pair(laptop, desktop);
  await world.pair(laptop, nas, "keep");
  if (server) { boxes.server = await world.machine("server"); boxes.serverPairing = await world.pair(laptop, boxes.server); }
  await laptop.copy();
  return boxes;
}
const takeOver = async (box) => {
  const [offer] = await box.takeover.offers();
  await box.takeover.start(offer.groupId);
  return box.restart();
};
const names = (list) => list.members.map((item) => item.name).sort();
const activeName = (list) => memberOf(list, list.activeId).name;

test("two takeovers pressed apart settle on one active, and the others move to it", timeout, async (t) => {
  const { laptop, desktop, server, nas } = await group(t, { server: true });
  await laptop.kill();
  server.cut = true;
  await takeOver(desktop);
  desktop.cut = true;
  server.cut = false;
  await takeOver(server);
  await put(path.join(desktop.home, "code", "app", "notes.txt"), "desktop worked alone\n");
  await put(path.join(server.home, "code", "app", "notes.txt"), "server worked alone\n");
  desktop.cut = false;
  for (let round = 0; round < 2; round += 1) for (const box of [desktop, server]) { await box.member.check(); if (!await standbyState(box.data)) await syncGroup(box.source); }
  const standing = await Promise.all([desktop, server].map(async (box) => ({ box, standby: await standbyState(box.data) })));
  assert.equal(standing.filter((item) => !item.standby).length, 1, "exactly one stays active");
  const winner = standing.find((item) => !item.standby).box, loser = standing.find((item) => item.standby);
  assert.ok(loser.standby.apart.files.some((item) => item.p === "notes.txt"), "what the other did alone is set aside");
  await winner.copy();
  assert.equal(activeName(await nas.group()), winner.name);
  assert.equal(activeName(await loser.box.group()), winner.name);
  assert.equal((await winner.source.saved()).destinations.length, 2, "the NAS and the other machine, not the dead laptop");
});

test("a takeover from an old list does not bring a removed machine back", timeout, async (t) => {
  for (const nasAway of [false, true]) {
    const { laptop, desktop, server, serverPairing, nas } = await group(t, { server: true });
    desktop.cut = true;
    await laptop.source.unpair(serverPairing.id);
    assert.deepEqual(names(await nas.group()), ["desktop", "laptop", "nas"]);
    desktop.cut = false;
    server.cut = true;
    await laptop.kill();
    nas.cut = nasAway;
    await takeOver(desktop);
    if (nasAway) {
      assert.ok(names(await desktop.group()).includes("server"), "nobody could tell it yet");
      nas.cut = false;
      await desktop.member.check();
    }
    await syncGroup(desktop.source);
    assert.deepEqual(names(await desktop.group()), ["desktop", "laptop", "nas"], `nas away: ${nasAway}`);
    assert.deepEqual(names(await nas.group()), ["desktop", "laptop", "nas"]);
    assert.ok(!(await desktop.source.saved()).destinations.some((item) => item.name === "server"));
    assert.ok(server.cut);
  }
});

test("the copy shown is the copy restored, and a newer incomplete one is the owner's choice", timeout, async (t) => {
  const { laptop, desktop } = await group(t);
  const locked = path.join(laptop.home, "code", "app", "locked.txt");
  await put(locked, "unreadable");
  await fs.chmod(locked, 0);
  await put(path.join(laptop.home, "code", "app", "notes.txt"), "newer, in a partial copy\n");
  await laptop.copy();
  await laptop.kill();
  const [offer] = await desktop.takeover.offers();
  const survey = await desktop.takeover.survey(offer.groupId);
  assert.equal(survey.copy.status, "complete");
  assert.notEqual(survey.partial.name, survey.copy.name);
  await assert.rejects(desktop.takeover.start(offer.groupId, { copy: "never-shown" }), { code: "copy-changed" });
  await desktop.takeover.start(offer.groupId, { copy: survey.partial.name });
  await desktop.restart();
  assert.equal(await fs.readFile(path.join(desktop.home, "code", "app", "notes.txt"), "utf8"), "newer, in a partial copy\n");
});

test("copies are ordered by epoch and number, never by a clock, and a losing takeover's copies are left out", () => {
  const snapshot = (name, createdAt, epoch, number, memberId, status = "complete") => ({ name, manifest: { createdAt, status, machine: { epoch, number, memberId } } });
  const all = [snapshot("fast-clock", "2027-01-01", 1, 9, "old"), snapshot("real", "2026-01-01", 2, 10, "winner"), snapshot("loser", "2026-06-01", 2, 40, "loser"),
    snapshot("partial", "2026-02-01", 2, 11, "winner", "partial")];
  const picked = pickCopies(all, new Map([[1, "old"], [2, "winner"]]));
  assert.equal(picked.complete.name, "real");
  assert.equal(picked.newest.name, "partial");
});

test("a replaced machine stops its agents before it compares, at once or once they can be stopped", timeout, async (t) => {
  const { laptop, desktop } = await group(t);
  const before = (await laptop.source.saved()).destinations.find((item) => item.name === "nas");
  laptop.whileStopping = () => put(path.join(laptop.home, "code", "app", "last-words.txt"), "written while stopping\n");
  laptop.cut = true;
  await takeOver(desktop);
  await desktop.copy();
  laptop.cut = false;
  await laptop.source.run(before.id);
  await laptop.check;
  assert.ok(await standbyState(laptop.data), laptop.log.join("\n"));
  assert.ok((await standbyState(laptop.data)).apart.files.some((item) => item.p === "last-words.txt"));
});

test("differences are only copied aside while the disk keeps its reserve", timeout, async (t) => {
  const { laptop } = await group(t);
  await put(path.join(laptop.home, "code", "app", "notes.txt"), "changed\n");
  const report = await keepApart({ dataDir: laptop.data, home: laptop.home, projects: laptop.projects(), number: Number.MAX_SAFE_INTEGER, freeBytes: async () => 2048 * 1024 * 1024 + 4 });
  const notes = report.files.find((item) => item.p === "notes.txt");
  assert.equal(notes.copied, false);
  assert.ok(report.skipped >= 1);
});

test("a takeover is concluded from what was restored, even when the report of it was not written", timeout, async (t) => {
  const { laptop, desktop } = await group(t);
  await laptop.kill();
  const [offer] = await desktop.takeover.offers();
  await desktop.takeover.start(offer.groupId);
  const { taken } = await desktop.restart({ beforeFinish: () => fs.rm(path.join(desktop.data, "backup", "restore-report.json")) });
  assert.equal(taken.status, "taken");
  assert.equal((await desktop.group()).epoch, 2);
});

test("a signature covers the body really received", timeout, async (t) => {
  const { laptop, nas } = await group(t);
  const list = await nas.group();
  const { repository } = list.members.find((item) => item.name === "nas");
  const identity = await laptop.member.identity();
  const url = `/api/peer/v1/repositories/${repository}/hashes`;
  const signed = JSON.stringify({ names: [] });
  const post = (body) => new Promise((resolve, reject) => {
    const headers = { ...proofHeaders(identity, { method: "POST", url, groupId: list.groupId, epoch: list.epoch, to: repository, body: bodyHash(signed) }), "x-noyau-sha256": bodyHash(signed), "content-type": "application/json" };
    const request = https.request({ host: "127.0.0.1", port: nas.port, method: "POST", path: url, rejectUnauthorized: false, headers }, (response) => { response.resume(); resolve(response.statusCode); });
    request.on("error", reject);
    request.end(body);
  });
  assert.equal(await post(signed), 200);
  assert.equal(await post(JSON.stringify({ names: ["repo.json"] })), 403);
});

test("on standby nothing writes to an agent until the owner says so, and then only a person", async (t) => {
  const base = await fs.mkdtemp(path.join((await import("node:os")).tmpdir(), "noyau-standby-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  assert.equal(await standbyRefusal(base, { byPerson: false }), null);
  await put(path.join(base, "peers", "standby.json"), JSON.stringify({ groupId: "g", by: "desktop" }));
  assert.equal((await standbyRefusal(base, { byPerson: true })).code, "standby");
  await put(path.join(base, "peers", "standby.json"), JSON.stringify({ groupId: "g", by: "desktop", open: true }));
  assert.equal(await standbyRefusal(base, { byPerson: true }), null);
  assert.equal((await standbyRefusal(base, { byPerson: false })).code, "standby");
});
