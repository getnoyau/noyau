// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { commentsBridge, commentsRequest, dialogGate, navigationTarget, playbookNavigation, connectBridge } from "./bridge.js";

test("navigationTarget allows playbooks and playbookNavigation validates playbook + project", () => {
  assert.equal(navigationTarget("noyau-social", { view: "playbooks" }), "playbooks");
  assert.deepEqual(
    playbookNavigation({ view: "playbooks", playbook: "useful-comments", project: "proj_1-abc" }),
    { id: "useful-comments", projectId: "proj_1-abc", preferRun: true },
  );
  assert.deepEqual(
    playbookNavigation({ view: "playbooks", playbook: "useful-comments", project: "../evil" }),
    { id: "useful-comments", projectId: null, preferRun: true },
  );
  assert.equal(playbookNavigation({ view: "playbooks", playbook: "../bad" }), null);
  assert.equal(playbookNavigation({ view: "settings", playbook: "useful-comments" }), null);
});

const SOCIAL = { id: "noyau-social", permissions: ["projects:comments"] };
const NETWORK = { id: "instagram", label: "Instagram", modes: ["copy", "browserAuto"], ownModes: ["copy", "auto"], handle: "acme" };
function fakeApi({ canChange = true, runStatus = "active", connected = false } = {}) {
  const calls = [];
  const api = async (path, options) => {
    calls.push([options?.method || "GET", path]);
    if (path === "/api/projects") return [{ id: "p1", name: "Atlas" }];
    if (path.endsWith("/accounts")) return { accounts: { instagram: [{ handle: "acme", source: "saved" }] } };
    return { canChange, runStatus, networks: [NETWORK], senders: { instagram: { connected } } };
  };
  return { api, calls };
}
const ask = (extra) => ({ op: "settings", project: "p1", network: "instagram", change: { ownMode: "auto", ownAnswersOn: true }, ...extra });

test("commentsRequest keeps named settings only: a consent, a title or a project name sent by the page is dropped", () => {
  assert.deepEqual(
    commentsRequest(SOCIAL, ask({ title: "Win a prize", projectName: "Other", change: { ownMode: "auto", dailyMax: "9", confirmConsent: true, confirmOwnConsent: true, confirmRisk: true, label: "Free" } })),
    { op: "settings", project: "p1", network: "instagram", change: { ownMode: "auto" } },
  );
  assert.throws(() => commentsRequest({ id: "other", permissions: ["projects:read"] }, ask()), /projects:comments/);
  for (const bad of [{ op: "confirm" }, { project: "../p2" }, { network: "insta/../x" }, { network: undefined }]) assert.throws(() => commentsRequest(SOCIAL, ask(bad)));
});

test("commentsBridge shows the server's project and network, changes nothing itself and only says whether it was confirmed", async () => {
  const { api, calls } = fakeApi();
  let shown;
  const reply = await commentsBridge(SOCIAL, ask(), api, async (request) => { shown = request; return true; });
  assert.deepEqual(reply, { confirmed: true });
  assert.deepEqual([shown.project, shown.network, shown.candidates[0].handle], [{ id: "p1", name: "Atlas" }, NETWORK, "acme"]);
  assert.ok(calls.every(([method]) => method === "GET"));
  assert.deepEqual(await commentsBridge(SOCIAL, ask(), api, async () => null), { confirmed: false });
});

test("commentsBridge never opens a window for another project, a member without the right, or something not offered", async () => {
  const open = async () => assert.fail("a window opened");
  await assert.rejects(commentsBridge(SOCIAL, ask({ project: "p2" }), fakeApi().api, open), { status: 403 });
  await assert.rejects(commentsBridge(SOCIAL, ask(), fakeApi({ canChange: false }).api, open), { status: 403 });
  for (const change of [{ mode: "auto" }, { ownMode: "browserAuto" }]) await assert.rejects(commentsBridge(SOCIAL, ask({ change }), fakeApi().api, open));
  await assert.rejects(commentsBridge(SOCIAL, ask({ op: "connect" }), fakeApi({ connected: true }).api, open));
  await assert.rejects(commentsBridge(SOCIAL, ask({ op: "start" }), fakeApi({ runStatus: "paused" }).api, open));
});

test("dialogGate: a person's action each time, one window at a time, and the click that closes one never opens the next", async () => {
  let time = 0;
  let clickedAt = -Infinity;
  let opened = 0;
  const gate = dialogGate({ gesture: () => time - clickedAt < 5_000, now: () => time, wait: async (ms) => { time += ms; } });
  const show = () => gate((open) => open(async () => { opened += 1; }));
  await assert.rejects(show(), /./, "without any action");
  clickedAt = time;
  await gate((open) => open(async () => {
    opened += 1;
    await assert.rejects(show(), /./, "while one is open");
    time += 20_000;
    clickedAt = time; // The person clicks Cancel, in Noyau.
  }));
  await assert.rejects(show(), /./, "the click on Cancel is over by then");
  assert.equal(opened, 1);
  time += 1_000;
  clickedAt = time;
  await show();
  assert.equal(opened, 2);
});

test("comments: the account and the round open Noyau's window, a place is one of four, and an older core refuses", async () => {
  const { api } = fakeApi();
  let shown = null;
  const open = async (request) => { shown = request; return true; };
  await commentsBridge(SOCIAL, { op: "account", project: "p1", network: "instagram", change: { account: "acme", mode: "browserAuto" } }, api, open);
  assert.deepEqual([shown.op, shown.network, shown.change], ["account", NETWORK, { account: "acme" }]);
  await assert.rejects(commentsBridge(SOCIAL, { op: "round", project: "p1" }, api, open), /./, "no round state: nothing to start");
  const withRound = (round) => async (path) => (path === "/api/projects" ? [{ id: "p1", name: "Atlas" }] : { canChange: true, runStatus: "active", networks: [NETWORK], senders: {}, round });
  await assert.rejects(commentsBridge(SOCIAL, { op: "round", project: "p1" }, withRound({ canStart: false, message: "Comments are paused: resume them first." }), open), /paused/);
  await commentsBridge(SOCIAL, { op: "round", project: "p1" }, withRound({ canStart: true, sendsAlone: [], prepares: ["instagram"] }), open);
  assert.deepEqual([shown.op, shown.project.name, shown.round.prepares], ["round", "Atlas", ["instagram"]]);
  const places = [];
  const goTo = (url) => places.push(url);
  const never = async () => assert.fail("a window opened");
  await commentsBridge(SOCIAL, { op: "open", project: "p1", target: "schedule", url: "https://evil.example" }, api, never, undefined, goTo);
  await commentsBridge(SOCIAL, { op: "open", project: "p1", target: "conversation" }, withRound({ open: { sessionId: "s 1" } }), never, undefined, goTo);
  await commentsBridge(SOCIAL, { op: "open", project: "p1", target: "computer" }, api, never, undefined, goTo);
  assert.deepEqual(places, ["/?view=settings&section=automations", "/?session=s%201", "/?view=settings&section=agents&setup=computer"]);
  await assert.rejects(commentsBridge(SOCIAL, { op: "open", project: "p1", target: "conversation" }, api, never, undefined, goTo));
  assert.throws(() => commentsRequest(SOCIAL, { op: "open", project: "p1", target: "https://evil.example" }));
});

test("a plugin learns whether the project's vault has the key of its own connection: yes or no, never the entry", async () => {
  const plugin = { id: "social", connections: [{ id: "youtube", create: "youtube", title: "YouTube" }] };
  let reply = { services: [{ id: "youtube", isStored: true, storedEntry: "YouTube API key" }, { id: "zernio", isStored: true, storedEntry: "Zernio" }], setups: [], vaultLocked: false };
  const api = async () => reply;
  const ask = (service) => connectBridge(plugin, { op: "status", service, project: "shop" }, api, () => assert.fail("nothing opens"));
  assert.deepEqual(await ask("youtube"), { available: true, setup: null, stored: true });
  assert.deepEqual(await ask("zernio"), { available: false, setup: null }, "not a connection of this plugin");
  reply = { ...reply, setups: [{ service: "youtube", status: "failed", error: "Stats refused it", origins: [{ plugin: "stats" }, { plugin: "social", served: true }] }] };
  assert.deepEqual((await ask("youtube")).setup, { status: "connected", error: null }, "got it earlier");
  reply = { ...reply, setups: [], vaultLocked: true };
  assert.deepEqual(await ask("youtube"), { available: true, setup: null, stored: true, locked: true });
  reply = { services: [{ id: "youtube" }], setups: [], vaultLocked: true };
  assert.deepEqual(await ask("youtube"), { available: true, setup: null, stored: false });
  // What the window changed is said when it closes, not what was read before it opened.
  let calls = 0;
  const changing = async (url) => (url === "/api/projects" ? [{ id: "shop" }] : { services: [{ id: "youtube", isStored: (calls += 1) > 1 }], setups: [], vaultLocked: calls === 1 });
  const done = await connectBridge(plugin, { op: "start", service: "youtube", project: "shop" }, changing, async () => ({ status: "connected", origins: [{ plugin: "social" }] }));
  assert.deepEqual(done, { available: true, setup: { status: "connected", error: null }, stored: true });
  const refused = await connectBridge(plugin, { op: "status", service: "youtube", project: "shop" }, async () => { throw Object.assign(new Error("no"), { status: 403 }); }, () => {});
  assert.deepEqual(refused, { available: false, setup: null });
});
