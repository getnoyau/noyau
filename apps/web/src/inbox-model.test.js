// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { agentKey, dismissInboxItem, forgetEnded, inboxSections, levelOf, readDismissed } from "./inbox-model.js";

const ask = { sessionId: "s-nova", kind: "question", at: "t1" };
const reply = { sessionId: "s-atlas", kind: "reply", at: "t2" };
const feed = [
  { id: "f1", level: "action", title: "Reminder" },
  { id: "f2", level: "info", kind: "agent", target: { kind: "session", id: "s-atlas" } },
  { id: "f3", level: "action", kind: "agent", target: { kind: "session", id: "s-nova" } },
  { id: "f4", level: "alert", readAt: "x" },
  { id: "f5", kind: "build" },
];

test("asks and unread alerts need you; an asking agent's own entry is not shown twice", () => {
  const { needs, recent, unreadRecent } = inboxSections({ agents: [ask, reply], feed });
  assert.deepEqual(needs.map((entry) => entry.key), [`agent-${agentKey(ask)}`, "f1", "f5"]);
  assert.deepEqual(recent.map((entry) => entry.key), ["f2", "f4"]);
  assert.equal(unreadRecent, 1);
});

test("a cleared ask leaves, and its agent's entry falls back to recent", () => {
  const { needs, recent } = inboxSections({ agents: [ask], feed, dismissed: { [agentKey(ask)]: 1 } });
  assert.ok(!needs.some((entry) => entry.source === "agent"));
  assert.ok(recent.some((entry) => entry.key === "f3"));
});

test("entries written before levels: agent news and shares are results", () => {
  assert.equal(levelOf({ kind: "agent" }), "info");
  assert.equal(levelOf({ kind: "share" }), "info");
  assert.equal(levelOf({ kind: "reminder" }), "action");
});

test("clearing one permission never hides the agent's next one, nor the same one asked again", (t) => {
  const saved = new Map();
  globalThis.localStorage = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  globalThis.window = new EventTarget();
  t.after(() => { delete globalThis.localStorage; delete globalThis.window; });
  const asks = (ask) => ({ sessionId: "s-nova", kind: "prompt", ask });
  const shown = (...agents) => inboxSections({ agents, dismissed: readDismissed() }).needs.length;
  // Cleared with an older version: one key for every permission of the agent.
  localStorage.setItem("noyau:inbox-dismissed", JSON.stringify({ "s-nova|prompt|": 1 }));
  assert.equal(shown(asks("call:a")), 1);
  dismissInboxItem([asks("call:a"), ask]);
  forgetEnded([asks("call:a")]);
  assert.equal(shown(asks("call:a")), 0);
  assert.equal(shown(asks("call:b")), 1);
  forgetEnded([asks("call:b")]);
  assert.equal(shown(asks("call:a")), 1);
  // A dated request keeps its own answer.
  assert.deepEqual(Object.keys(readDismissed()), [agentKey(ask)]);
});
