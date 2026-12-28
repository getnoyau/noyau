// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import https from "node:https";
import path from "node:path";
import { execFile } from "node:child_process";
import test from "node:test";
import { promisify } from "node:util";
import { machines, put } from "../test-support/peer-machines.js";
import { keepApart } from "./apart.js";
import { pickCopies } from "./copies.js";
import { groupStore, memberOf, signList, voteOf } from "./group.js";
import { loadIdentity } from "./identity.js";
import { standbyRefusal, standbyState } from "./member.js";
import { bodyHash, proofHeaders } from "./signed.js";
import { syncGroup } from "./source-group.js";

const timeout = { timeout: 240_000 };
const git = (root, ...args) => promisify(execFile)("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "core.hooksPath=/dev/null", ...args]);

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

test("after a settled double takeover the group can be taken over again", async (t) => {
  const base = await fs.mkdtemp(path.join((await import("node:os")).tmpdir(), "noyau-chain-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const ids = {};
  for (const name of "ABCD") ids[name] = await loadIdentity(path.join(base, name));
  const members = Object.entries(ids).map(([name, item]) => ({ id: item.id, name, signKey: item.signKey, boxKey: item.boxKey, pin: "p", addresses: [], role: "takeover", repository: null, keys: {} }));
  const list = (name, epoch, version, number) => signList({ groupId: "group-1", epoch, version, activeId: ids[name].id, from: { memberId: ids.A.id, epoch: epoch - 1, number }, members }, ids[name]);
  const first = list("A", 1, 1, 0), lost = list("B", 2, 2, 5), kept = list("C", 2, 2, 9), next = list("D", 3, 3, 12);
  const sender = groupStore(path.join(base, "sender")), other = groupStore(path.join(base, "other"));
  await sender.set(first);
  await sender.accept("group-1", [first, lost]);
  await sender.accept("group-1", [first, kept]);
  await sender.set(next);
  await other.set(first);
  await other.accept("group-1", [first, kept]);
  assert.equal((await other.accept("group-1", await sender.history("group-1"))).epoch, 3);
  // An older step is skipped, never a list that cannot be trusted at the end.
  await assert.rejects(other.accept("group-1", [lost]), { code: "superseded" });
  await assert.rejects(other.accept("group-1", [{ ...list("D", 4, 4, 13), sig: next.sig }]), { code: "not-a-member" });
});

test("commits the losing machine made alone are listed", timeout, async (t) => {
  const { laptop, desktop, server } = await group(t, { server: true });
  const repo = path.join(laptop.home, "code", "app", "lib");
  await fs.mkdir(repo, { recursive: true });
  await git(repo, "init", "-q", "-b", "main");
  await put(path.join(repo, "a.txt"), "one\n");
  await git(repo, "add", "-A");
  await git(repo, "commit", "-qm", "one");
  await laptop.copy();
  await laptop.kill();
  server.cut = true;
  await takeOver(desktop);
  desktop.cut = true;
  server.cut = false;
  await takeOver(server);
  for (const box of [desktop, server]) await git(path.join(box.home, "code", "app", "lib"), "commit", "-q", "--allow-empty", "-m", `alone on ${box.name}`);
  desktop.cut = false;
  for (let round = 0; round < 2; round += 1) for (const box of [desktop, server]) { await box.member.check(); if (!await standbyState(box.data)) await syncGroup(box.source); }
  const [loser] = (await Promise.all([desktop, server].map(async (box) => ({ box, standby: await standbyState(box.data) })))).filter((item) => item.standby);
  assert.deepEqual(loser.standby.apart.repositories.map((item) => [path.relative(loser.box.home, item.root), item.refs]), [[path.join("code", "app", "lib"), ["refs/heads/main"]]]);
});

test("edits never committed on the replaced machine are listed by repository and set aside, worktrees included", timeout, async (t) => {
  const { laptop, desktop } = await group(t);
  const repo = path.join(laptop.home, "code", "app", "lib"), tree = path.join(laptop.home, "code", "lib-agent");
  await fs.mkdir(repo, { recursive: true });
  await git(repo, "init", "-q", "-b", "main");
  await put(path.join(repo, "kept.txt"), "one\n");
  await put(path.join(repo, "gone.txt"), "one\n");
  await git(repo, "add", "-A");
  await git(repo, "commit", "-qm", "one");
  await git(repo, "worktree", "add", "-q", "-b", "agent", tree);
  // Already uncommitted when the copy is made, and untouched since: the other machine has it.
  await put(path.join(repo, "draft.txt"), "in the copy\n");
  await fs.utimes(path.join(repo, "draft.txt"), new Date("2026-01-01"), new Date("2026-01-01"));
  await laptop.copy();
  await laptop.kill();
  await takeOver(desktop);
  await desktop.copy();
  await put(path.join(repo, "kept.txt"), "edited alone\n");
  await put(path.join(repo, "new.txt"), "written alone\n");
  await put(path.join(tree, "kept.txt"), "an agent's edit\n");
  await put(path.join(repo, ".env"), "KEY=1\n");
  await fs.rm(path.join(repo, "gone.txt"));
  await laptop.restart();
  const { apart } = await standbyState(laptop.data);
  const listed = apart.files.filter((item) => item.repository).map((item) => [path.relative(laptop.home, item.repository), item.p, item.copied]).sort();
  assert.deepEqual(listed, [["code/app/lib", ".env", false], ["code/app/lib", "gone.txt", false], ["code/app/lib", "kept.txt", true], ["code/app/lib", "new.txt", true], ["code/lib-agent", "kept.txt", true]]);
  const aside = await fs.readdir(path.join(apart.folder, "uncommitted"));
  const contents = await Promise.all(aside.map((name) => fs.readFile(path.join(apart.folder, "uncommitted", name, "kept.txt"), "utf8")));
  assert.deepEqual(contents.sort(), ["an agent's edit\n", "edited alone\n"]);
});

test("an elected list is followed only with the signed votes of a majority, and the owner's outranks it", async (t) => {
  const base = await fs.mkdtemp(path.join((await import("node:os")).tmpdir(), "noyau-votes-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const ids = {};
  for (const name of "ABC") ids[name] = await loadIdentity(path.join(base, name));
  const members = Object.entries(ids).map(([name, item]) => ({ id: item.id, name, signKey: item.signKey, boxKey: item.boxKey, pin: "p", addresses: [], role: "takeover", repository: null, keys: {} }));
  const list = (name, epoch, extra = {}) => signList({ groupId: "group-1", epoch, version: epoch, activeId: ids[name].id, from: null, members, ...extra }, ids[name]);
  const votes = (epoch, candidate, voters) => [...voters].map((voter) => ({ from: ids[voter].id, proof: ids[voter].sign(voteOf("group-1", epoch, ids[candidate].id, ids[voter].id)) }));
  const first = list("A", 1);
  const store = groupStore(path.join(base, "held"));
  await store.set(first);
  for (const bad of [[], votes(2, "B", "B"), votes(1, "B", "BC"), [...votes(2, "B", "B"), ...votes(2, "B", "B")], votes(2, "C", "BC")]) {
    await assert.rejects(store.accept("group-1", [list("B", 2, { by: "election", votes: bad })]), { code: "not-elected" });
  }
  assert.equal((await store.accept("group-1", [list("B", 2, { by: "election", votes: votes(2, "B", "BC") })])).epoch, 2);
  // The owner pressed on another machine for the same epoch: that one wins, whatever the order of the two machines.
  assert.equal((await store.accept("group-1", [list("A", 2, { by: "owner" })])).activeId, ids.A.id);
  await assert.rejects(store.accept("group-1", [list("B", 2, { by: "election", votes: votes(2, "B", "BC") })]), { code: "superseded" });
});

test("at the same epoch and version, a voter holding the elected list takes the owner's, which turns automatic mode off", async (t) => {
  const base = await fs.mkdtemp(path.join((await import("node:os")).tmpdir(), "noyau-tie-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const ids = {};
  for (const name of "ABC") ids[name] = await loadIdentity(path.join(base, name));
  const members = Object.entries(ids).map(([name, item]) => ({ id: item.id, name, signKey: item.signKey, boxKey: item.boxKey, pin: "p", addresses: [], role: "takeover", repository: null, keys: {} }));
  const list = (name, epoch, extra = {}) => signList({ groupId: "group-1", epoch, version: 5, activeId: ids[name].id, from: null, members, ...extra }, ids[name]);
  const votes = [..."BC"].map((voter) => ({ from: ids[voter].id, proof: ids[voter].sign(voteOf("group-1", 2, ids.B.id, ids[voter].id)) }));
  const elected = list("B", 2, { by: "election", auto: true, votes });
  // Whatever the two machines' order: the owner's press is on either one.
  for (const owner of ["A", "C"]) {
    const store = groupStore(path.join(base, `voter-${owner}`));
    await store.set(signList({ groupId: "group-1", epoch: 1, version: 4, activeId: ids.A.id, from: null, members, auto: true }, ids.A));
    await store.accept("group-1", [elected]);
    const held = await store.accept("group-1", [list(owner, 2, { by: "owner" })]);
    assert.deepEqual([held.activeId, held.auto, (await store.current("group-1")).activeId], [ids[owner].id, undefined, ids[owner].id]);
    await assert.rejects(store.accept("group-1", [elected]), { code: "superseded" });
  }
});
