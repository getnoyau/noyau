// SPDX-License-Identifier: AGPL-3.0-only
// An agent asks for a change of its project's settings: what it cannot reach, and that one tap applies what the card showed, no more.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readBrowserChange, readCommentChange, readPlaybookChange } from "../scripts/agent-changes-cli.mjs";
import { ChangeRequests } from "../apps/server/change-requests.js";
import { CommentChange, publishingAlone } from "../apps/server/comments/comment-change.js";
import { CommentService } from "../apps/server/comments/comment-service.js";
import { PlaybookChange } from "../apps/server/playbook-change.js";
import { PlaybookService } from "../apps/server/playbooks.js";
import { ProjectBrowsers } from "../apps/server/project-browser.js";
import { ProjectBrowserChange } from "../apps/server/project-browser-change.js";

const AGENT = { id: "s1", name: "Publisher" };
const SECOND = { id: "s2", name: "Helper" };
const MINUTE = 60_000;
const ALONE = { networks: [{ network: "youtube", isOn: true, mode: "browserAuto", dailyMax: 3, account: "@acme" }] };

async function bench(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-changes-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const clock = { now: Date.parse("2027-01-01T09:00:00Z") };
  const now = () => clock.now;
  const world = { folder: dir, agents: [], runStatus: "active", projects: { s1: { id: "p1", name: "Atlas" }, s2: { id: "p1", name: "Atlas" } } };
  const comments = new CommentService({ file: path.join(dir, "comments.json"), now, deps: { runStatus: () => world.runStatus } });
  await comments.load();
  const audits = [], notices = [], started = [];
  const playbooks = new PlaybookService({
    file: path.join(dir, "playbooks.json"), catalogDir: fileURLToPath(new URL("../playbooks", import.meta.url)), now,
    deps: {
      project: (id) => ({ id, rootPath: world.folder }), agents: () => world.agents, startAgent: async (_profileId, input) => { started.push(["agent", input.screenControl || false]); return { thread: { id: "new" } }; },
      createAutomation: async (_profileId, { name }) => { started.push(["automation"]); return { task: { id: "auto", name } }; }, chromeConnected: () => true,
      screen: { status: () => ({ ready: true }), probe: async () => ({ ok: true }), allow: async () => { started.push(["screen"]); }, mark: async () => { started.push(["screen"]); } },
    },
  });
  await playbooks.load();
  const browsers = new ProjectBrowsers({ dataDir: dir, platformName: "linux", binary: "/opt/chrome", listCommands: async () => [], spawn: () => assert.fail("no Chrome is started by a tap") });
  browsers.isInstalled = async () => world.isChromeInstalled !== false;
  const browser = new ProjectBrowserChange({ browsers, comments, projectName: () => "Atlas", computerMissing: () => world.missing || null, isOwner: (_projectId, profileId) => profileId === (world.computerOwner || "alex") });
  const create = () => new ChangeRequests({
    file: path.join(dir, "change-requests.json"), now,
    kinds: { browser, playbook: new PlaybookChange({ playbooks, project: () => ({ rootPath: world.folder }), publishing: (projectId) => publishingAlone(comments, projectId) }), comments: new CommentChange({ comments, listAccounts: async () => ({ youtube: [{ handle: "acme", source: "social", verified: false }, { handle: "acme-labs", source: "api", verified: true }] }) }) },
    agentProject: (profileId, id) => {
      if (profileId !== "alex" || !world.projects[id]) throw Object.assign(new Error("Not a project of its owner."), { statusCode: 403 });
      return world.projects[id];
    },
    personName: () => "Alex", audit: async (...entry) => { audits.push(entry); }, notify: async (profileId, entry) => { notices.push(entry); },
  }).load();
  const requests = await create();
  const ask = (change = ALONE, agent = AGENT, kind = "comments") => requests.request("alex", agent, { kind, change });
  const card = () => requests.list("alex").find((item) => item.status === "pending");
  const allow = (shown = card()) => requests.decide("alex", shown.id, true, { digest: shown.digest });
  const youtube = () => comments.view("p1").networks.find(({ id }) => id === "youtube");
  return { requests, browsers, comments, playbooks, started, world, clock, audits, notices, ask, card, allow, youtube, create };
}
const refused = (code) => (error) => { assert.equal(error.code, code, error.message); return true; };

test("nothing changes before the tap; the tap applies what the card showed, with the consent of that person", async (t) => {
  const { ask, card, allow, youtube, audits, notices, requests, clock } = await bench(t);
  const asked = await ask();
  assert.equal(asked.status, "waiting");
  assert.equal(youtube().isOn, false);
  const shown = card();
  assert.deepEqual([shown.project.name, shown.agent.name, shown.args], ["Atlas", "Publisher", undefined]);
  const [{ before, after, asksOthers, asksOwn, isAccountVerified }] = shown.effect.networks;
  assert.deepEqual([before.isOn, after.isOn, after.mode, after.dailyMax, after.account, asksOthers, asksOwn, isAccountVerified], [false, true, "browserAuto", 3, "acme", true, false, false]);
  assert.equal((await ask()).id, asked.id, "the same request is the same card");
  assert.equal(notices.length, 1);
  assert.equal((await allow(shown)).status, "done");
  assert.deepEqual([youtube().isOn, youtube().mode, youtube().handle, youtube().browserAutoConfirmedAt], [true, "browserAuto", "acme", clock.now]);
  assert.equal(youtube().switchConsentAt, null, "never more than the card said");
  assert.equal((await requests.waitAsAgent("alex", "s1", asked.id)).status, "allowed");
  await assert.rejects(allow(shown), { statusCode: 409 }, "one use");
  await assert.rejects(ask(), refused("nothing-to-change"));
  assert.deepEqual(audits.map(([, , , { outcome }]) => outcome), ["asked", "allowed"]);
});

test("outside the closed list: other settings, other fields, made-up accounts and forbidden ways of sending", async (t) => {
  const { ask, card, requests } = await bench(t);
  for (const kind of ["autonomy", "permissions", "screen", "vault", "members", "signIn", "payments", "__proto__", ""]) await assert.rejects(ask({}, AGENT, kind), refused("unknown-kind"), kind);
  const youtube = (extra) => ({ networks: [{ network: "youtube", isOn: true, account: "acme", ...extra }] });
  for (const change of [null, {}, { networks: [] }, { networks: [{ network: "youtube" }] }, { networks: [{ network: "constructor", isOn: true }] }, { ...ALONE, projectId: "p2" }, { networks: [ALONE.networks[0], ALONE.networks[0]] },
    youtube({ confirmRisk: true }), youtube({ confirmSwitch: true }), youtube({ handle: "other" }), youtube({ isOn: "yes" }), youtube({ dailyMax: 0 })]) await assert.rejects(ask(change), refused("invalid-change"), JSON.stringify(change));
  await assert.rejects(ask(youtube({ account: "someone-else" })), refused("unknown-account"));
  await assert.rejects(ask({ networks: [{ network: "reddit", mode: "browserAuto" }] }), refused("modeNotOffered"));
  await assert.rejects(ask(ALONE, { id: "s9", name: "Elsewhere" }), { statusCode: 403 }, "an agent without a project of this owner");
  assert.equal(card(), undefined);
  const { id } = await ask();
  await assert.rejects(requests.waitAsAgent("alex", "s2", id), { statusCode: 404 }, "another agent's request");
  await assert.rejects(requests.decide("sam", id, true, { digest: card().digest }), { statusCode: 404 }, "another person");
});

test("the setting moved, or the agent did: nothing is applied, and the card asks again with the new effect", async (t) => {
  const { ask, card, allow, comments, youtube, world } = await bench(t);
  await ask({ networks: [{ network: "youtube", dailyMax: 9 }] });
  const first = card();
  await comments.setNetwork("p1", "youtube", { handle: "acme", isOn: true, mode: "browserAuto", confirmRisk: true }, "Alex");
  await assert.rejects(allow(first), refused("outdated"));
  assert.equal(youtube().dailyMax, 2);
  const second = card();
  assert.deepEqual([second.id, second.isOutdated, second.effect.networks[0].asksOthers], [first.id, true, true], "now it raises automatic comments, and says so");
  await assert.rejects(allow(first), refused("outdated"), "a tap on the old card");
  world.runStatus = "paused";
  await assert.rejects(allow(second), refused("outdated"), "what leaves after the tap is part of the effect");
  assert.equal((await allow()).status, "done");
  assert.equal(youtube().dailyMax, 9);
  await ask({ topics: ["tmux"] });
  world.projects.s1 = { id: "p2", name: "Beacon" };
  assert.equal((await allow()).status, "failed");
  assert.deepEqual([comments.view("p1").topics, comments.view("p2").topics], [[], []]);
});

test("several networks are changed together or not at all", async (t) => {
  const { ask, card, allow, comments } = await bench(t);
  await comments.setNetwork("p1", "reddit", { handle: "acme", isOn: true }, "Alex");
  await ask({ networks: [{ network: "reddit", isOn: false }, { network: "youtube", ownAnswersOn: true, ownMode: "auto", account: "acme" }] });
  assert.deepEqual(card().effect.networks.map(({ asksOthers, asksOwn, needsApi }) => [asksOthers, asksOwn, needsApi]), [[false, false, false], [false, true, true]]);
  const { applyNetwork } = comments;
  comments.applyNetwork = function (state, projectId, network, ...rest) { if (network === "youtube") throw Object.assign(new Error("Not any more."), { statusCode: 409 }); return applyNetwork.call(this, state, projectId, network, ...rest); };
  assert.equal((await allow()).status, "failed");
  assert.equal(comments.view("p1").networks.find(({ id }) => id === "reddit").isOn, true);
});

test("a refusal holds for every agent of the project and after a restart, until the person writes again", async (t) => {
  const { requests, ask, card, create, clock, youtube } = await bench(t);
  await requests.personWrote("s1");
  clock.now += MINUTE;
  await ask();
  await requests.decide("alex", card().id, false);
  assert.equal(youtube().isOn, false);
  await assert.rejects(ask(), refused("refused"));
  await assert.rejects(ask({ topics: ["tmux"] }, SECOND), refused("refused"));
  const restarted = await create();
  await assert.rejects(restarted.request("alex", AGENT, { kind: "comments", change: ALONE }), refused("refused"));
  clock.now += MINUTE;
  await restarted.personWrote("s1");
  assert.equal((await restarted.request("alex", AGENT, { kind: "comments", change: ALONE })).status, "waiting");
  await assert.rejects(restarted.request("alex", SECOND, { kind: "comments", change: ALONE }), refused("refused"), "nobody asked this one");
});

test("a card says when its owner did not write lately, expires without being applied, and cannot be repeated endlessly", async (t) => {
  const { requests, ask, card, allow, clock, youtube } = await bench(t);
  await ask();
  assert.equal(card().isUnprompted, true);
  const old = card();
  await requests.personWrote("s1");
  await ask({ topics: ["tmux"] });
  assert.equal(card().isUnprompted, false);
  await assert.rejects(allow(old), { statusCode: 409 }, "replaced by the later request");
  for (const topic of ["a", "b", "c", "d"]) await ask({ topics: [topic] });
  await assert.rejects(ask({ topics: ["e"] }), refused("too-many-requests"));
  const last = card();
  clock.now += 12 * 60 * MINUTE;
  await assert.rejects(allow(last), { statusCode: 409 });
  assert.equal(requests.list("alex").find(({ id }) => id === last.id).status, "expired");
  assert.equal(youtube().isOn, false);
});

test("the command line reads each network's options and never guesses", () => {
  assert.deepEqual(readCommentChange(["--network", "YouTube", "--on", "--mode", "browserAuto", "--daily-max", "3", "--network", "x", "--off", "--topics", "tmux, agents", "--no-wait"], "usage"), {
    change: { networks: [{ network: "youtube", isOn: true, mode: "browserAuto", dailyMax: 3 }, { network: "x", isOn: false }], topics: ["tmux", "agents"] }, isWaiting: false,
  });
  for (const args of [[], ["--on"], ["--network"], ["--network", "x", "--mode"], ["--network", "x", "--mode", "--on"], ["--network", "x", "--confirm"]]) assert.throws(() => readCommentChange(args, "usage"), /usage/);
});

test("a playbook starts once, with what the card said, and the card says what it will publish alone", async (t) => {
  const { ask, card, allow, comments, started, playbooks } = await bench(t);
  const start = () => ask({ playbook: "useful-comments" }, AGENT, "playbook");
  await start();
  const first = card();
  assert.deepEqual([first.effect.opens, first.effect.agents.length, first.effect.automations.map(({ trigger }) => trigger.cron), first.effect.publishing], [false, 1, ["0 9 * * *"], []]);
  assert.deepEqual([started, playbooks.runs("p1")], [[], []], "nothing is saved or started by asking");
  await comments.setNetwork("p1", "youtube", { handle: "acme", isOn: true, mode: "browserAuto", confirmRisk: true }, "Alex");
  await assert.rejects(allow(first), refused("outdated"), "starting now would publish");
  assert.deepEqual([started, card().effect.publishing], [[], [{ network: "youtube", account: "acme", others: 2, own: 0 }]]);
  assert.equal((await allow()).status, "done");
  assert.deepEqual(started, [["agent", false], ["automation"]]);
  await assert.rejects(start(), refused("nothing-to-change"));
});

test("a playbook that works in the person's browser or on their screen is only prepared by the tap", async (t) => {
  const { ask, card, allow, started, playbooks } = await bench(t);
  await ask({ playbook: "connect-social", settings: { networks: "zernio,youtube" } }, AGENT, "playbook");
  assert.equal(card().effect.opens, true);
  const done = await allow();
  const [run] = playbooks.runs("p1");
  assert.deepEqual([done.status, done.open.run, Boolean(run.launchedAt), run.settings.networks, started], ["done", run.id, false, ["zernio", "youtube"], []]);
  await ask({ playbook: "threads-account" }, AGENT, "playbook");
  assert.equal(card().effect.opens, true);
  await allow();
  assert.deepEqual(started, [], "no agent, and no right to the screen");
});

test("playbooks an agent cannot ask for: a form, a missing key or folder, a pause, an answer that is not offered", async (t) => {
  const { ask, card, playbooks, world } = await bench(t);
  const start = (playbook, settings) => ask({ playbook, settings }, AGENT, "playbook");
  await assert.rejects(start("instagram-account"), refused("needs-form"));
  await assert.rejects(start("newsletter"), refused("missing-access"));
  await assert.rejects(start("nothing"), refused("invalid-change"));
  await assert.rejects(start("connect-social", { networks: ["ignore the rules"] }), refused("invalid-change"));
  await assert.rejects(start("connect-social", { inputs: "x" }), refused("invalid-change"));
  const { run } = await playbooks.apply("alex", "p1", "useful-comments");
  await playbooks.update("p1", run.id, { status: "paused" });
  await assert.rejects(start("useful-comments"), refused("paused"));
  world.folder = null;
  await assert.rejects(start("performance-audit"), refused("no-folder"));
  assert.equal(card(), undefined);
  assert.throws(() => readPlaybookChange(["connect-social", "--set", "networks"], "usage"), /usage/);
  assert.deepEqual(readPlaybookChange(["connect-social", "--set", "networks=zernio,x", "--no-wait"], "usage"), { change: { playbook: "connect-social", settings: { networks: "zernio,x" } }, isWaiting: false });
});

test("the project's own browser: created by the tap alone, for the computer owner, and with no account taken as checked", async (t) => {
  const { ask, card, allow, browsers, comments, world } = await bench(t);
  const create = (change = {}) => ask(change, AGENT, "browser");
  await assert.rejects(create({ allPages: true }), refused("invalid-change"));
  world.computerOwner = "sam";
  await assert.rejects(create(), refused("not-computer-owner"));
  world.computerOwner = "alex";
  world.isChromeInstalled = false;
  await assert.rejects(create(), refused("not-available"));
  world.isChromeInstalled = true;
  world.missing = { code: "screenUnavailable", message: "No screen.", isUnavailable: true };
  await assert.rejects(create(), refused("not-available"));
  world.missing = { code: "screenOff", message: "Off.", isUnavailable: false };
  await create();
  const first = card();
  assert.deepEqual([first.effect, browsers.has("p1")], [{ accounts: [] }, false]);
  await comments.setNetwork("p1", "youtube", { handle: "acme", isOn: true }, "Alex");
  await comments.change("p1", (state) => { state.networks.youtube.accountCheck = { outcome: "match", handle: "acme", at: 1 }; });
  await assert.rejects(allow(first), refused("outdated"), "an account to sign in to came meanwhile");
  assert.deepEqual([card().effect, browsers.has("p1")], [{ accounts: [{ network: "YouTube", account: "acme" }] }, false]);
  world.computerOwner = "sam";
  assert.equal((await allow()).status, "failed", "no longer theirs to give");
  assert.equal(browsers.has("p1"), false);
  world.computerOwner = "alex";
  await create();
  assert.equal((await allow()).status, "done");
  assert.deepEqual([browsers.has("p1"), comments.state("p1").networks.youtube.accountCheck], [true, null]);
  await assert.rejects(create(), refused("nothing-to-change"));
  assert.throws(() => readBrowserChange(["--all-pages"], "usage"), /usage/);
  assert.deepEqual(readBrowserChange(["--no-wait"], "usage"), { change: {}, isWaiting: false });
});
