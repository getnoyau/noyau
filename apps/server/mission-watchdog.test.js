// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { MAX_NUDGES, MissionWatchdog } from "./mission-watchdog.js";
import { answerFeature, upsertFeature } from "./mission-progress.js";
import { TrackingService } from "./tracking-service.js";

const MINUTE = 60_000;

async function fixture({ state = "available" } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-mission-"));
  const tracking = new TrackingService({ dir });
  const clock = { at: Date.now() };
  const env = { state, told: [], restarts: [], questions: [], cleared: [], stalled: [], stateAt: clock.at };
  const watchdog = new MissionWatchdog({
    now: () => clock.at,
    timings: { idleMs: 30 * MINUTE, stallMs: 24 * 60 * MINUTE, tickMs: MINUTE },
    deps: {
      projectIds: () => ["p1"],
      boards: (projectId) => tracking.watchable(projectId),
      patch: (projectId, slug, change) => tracking.patchWatch(projectId, slug, change),
      sessionOf: () => "s1",
      agentState: async () => ({ state: env.state, at: env.stateAt }),
      restartAgent: async (_id, from) => { env.restarts.push(from); env.state = "available"; env.stateAt = clock.at; },
      tell: async (_id, message) => { env.told.push(message); },
      notifyQuestion: async (_p, _b, feature) => { env.questions.push(feature.question.text); },
      clearQuestion: async (_p, _b, id) => { env.cleared.push(id); },
      notifyStalled: async (_p, _b, feature, info) => { env.stalled.push({ title: feature.title, ...info }); },
    },
  });
  const set = (ref, value) => tracking.setFeature("p1", "site", ref, value, { agentId: "s1", agentName: "Agent" });
  const tick = async () => { clock.at += MINUTE; await watchdog.tick(); };
  const wait = async (minutes) => { clock.at += minutes * MINUTE; await watchdog.tick(); };
  return { tracking, env, clock, set, tick, wait, end: () => fs.rm(dir, { recursive: true, force: true }) };
}

test("blocked keeps the note as its question, so older agents are not broken", () => {
  const { feature } = upsertFeature([], "Ship", { status: "blocked", note: "Which domain?" });
  assert.deepEqual({ text: feature.question.text, choices: feature.question.choices }, { text: "Which domain?", choices: [] });
  const explicit = upsertFeature([], "Ship", { status: "blocked", question: "Pick one", choices: "A|B| ", note: "later" }).feature;
  assert.deepEqual(explicit.question.choices, ["A", "B"]);
  assert.equal(upsertFeature([], "Ship", { status: "blocked" }).feature.question, undefined, "no note, no question: the watchdog asks the agent for one");
  const list = upsertFeature([], "Ship", { status: "blocked", question: "Q" }).features;
  assert.equal(upsertFeature(list, "Ship", { status: "inProgress" }).feature.question, undefined, "unblocked: the question is gone");
});

test("an answer sends the feature back to work and keeps what was said", () => {
  const { features } = upsertFeature([], "Ship", { status: "blocked", question: "Which?", choices: "A|B" });
  const { feature } = answerFeature(features, "Ship", "A");
  assert.equal(feature.status, "inProgress");
  assert.equal(feature.question, undefined);
  assert.deepEqual({ question: feature.answer.question, text: feature.answer.text }, { question: "Which?", text: "A" });
  assert.throws(() => answerFeature(features, "Ship", " "), /Answer required/);
  assert.throws(() => answerFeature([feature], "Ship", "x"), /not waiting/);
});

test("an idle owner agent is nudged once per idle period with the next feature", async () => {
  const f = await fixture();
  try {
    await f.set("Design", { status: "done", commit: "abcdef1" });
    await f.set("Build", { status: "inProgress" });
    await f.set("Launch", { status: "planned" });
    await f.wait(10);
    assert.deepEqual(f.env.told, [], "not idle long enough");
    await f.wait(25);
    assert.equal(f.env.told.length, 1);
    assert.match(f.env.told[0], /continue with "Build"/);
    assert.match(f.env.told[0], /--status blocked --question/);
    await f.wait(10);
    assert.equal(f.env.told.length, 1, "once per idle period");
    const shown = (await f.tracking.missionOf("p1", ["s1"])).features.find((feature) => feature.title === "Build");
    assert.equal(shown.stalled, true, "the view shows it as stalled");
    await f.set("Build", { status: "done", test: "t" });
    const after = (await f.tracking.missionOf("p1", ["s1"])).features.find((feature) => feature.title === "Launch");
    assert.equal(after.stalled, undefined, "progress clears the stalled marks");
  } finally { await f.end(); }
});

test("a working agent is left alone", async () => {
  const f = await fixture({ state: "working" });
  try {
    await f.set("Build", { status: "inProgress" });
    await f.wait(60);
    assert.deepEqual(f.env.told, []);
  } finally { await f.end(); }
});

test("a stopped agent is restarted first, then told where to continue", async () => {
  const f = await fixture({ state: "stopped" });
  try {
    await f.set("Build", { status: "inProgress" });
    await f.wait(35);
    assert.deepEqual(f.env.restarts, ["stopped"]);
    await f.tick();
    assert.equal(f.env.told.length, 1, "told once it is back");
    assert.match(f.env.told[0], /continue with "Build"/);
  } finally { await f.end(); }
});

test("three nudges per feature, then the founder hears it once", async () => {
  const f = await fixture();
  try {
    await f.set("Build", { status: "inProgress" });
    for (let round = 0; round < MAX_NUDGES + 3; round++) await f.wait(31);
    assert.equal(f.env.told.length, MAX_NUDGES);
    assert.deepEqual(f.env.stalled, [{ title: "Build", reason: "nudges" }]);
  } finally { await f.end(); }
});

test("a blocked feature asks the founder once, and the watchdog does not nudge past it", async () => {
  const f = await fixture();
  try {
    await f.set("Build", { status: "blocked", question: "Which domain?", choices: "a.com|b.com" });
    await f.wait(40);
    await f.wait(40);
    assert.deepEqual(f.env.questions, ["Which domain?"], "notified once");
    assert.deepEqual(f.env.told, [], "it waits for the founder, not for the agent");
    assert.deepEqual(f.env.stalled, [], "and a mission waiting for an answer is not stuck");
    const view = (await f.tracking.missionOf("p1", ["s1"])).features[0];
    assert.deepEqual(view.question, { text: "Which domain?", choices: ["a.com", "b.com"] });
  } finally { await f.end(); }
});

test("a feature blocked with no question gets one nudge asking for it", async () => {
  const f = await fixture();
  try {
    await f.set("Build", { status: "blocked" });
    await f.wait(35);
    await f.wait(35);
    assert.equal(f.env.told.length, 1);
    assert.match(f.env.told[0], /blocked without a question/);
  } finally { await f.end(); }
});

test("a mission with no progress for a day tells the founder once, naming the feature", async () => {
  const f = await fixture({ state: "working" });
  try {
    await f.set("Build", { status: "inProgress" });
    await f.wait(23 * 60);
    assert.deepEqual(f.env.stalled, []);
    await f.wait(90);
    await f.wait(90);
    assert.deepEqual(f.env.stalled, [{ title: "Build", reason: "idle" }]);
    await f.set("Build", { note: "moving" });
    await f.wait(1);
    await f.wait(25 * 60);
    assert.equal(f.env.stalled.length, 2, "progress re-arms it");
  } finally { await f.end(); }
});

test("an answered question, or a feature the agent unblocks, leaves the inbox", async () => {
  const f = await fixture({ state: "working" });
  try {
    const { feature } = await f.set("Build", { status: "blocked", question: "Which?" });
    await f.tick();
    assert.deepEqual(f.env.cleared, []);
    await f.tracking.answerFeature("p1", "site", "Build", "A");
    await f.tick();
    assert.deepEqual(f.env.cleared, [feature.id]);
    await f.tick();
    assert.equal(f.env.cleared.length, 1, "cleared once");
    await f.set("Other", { status: "blocked", question: "And?" });
    await f.tick();
    const other = (await f.tracking.get("p1", "site")).features.find((item) => item.title === "Other");
    await f.set("Other", { status: "inProgress" });
    await f.tick();
    assert.deepEqual(f.env.cleared, [feature.id, other.id], "the agent unblocking it clears it too");
  } finally { await f.end(); }
});
