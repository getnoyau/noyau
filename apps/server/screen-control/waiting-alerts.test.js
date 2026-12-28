// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { unreached } from "./unreached.js";
import { createWaitingAlerts } from "./waiting-alerts.js";

function build({ system = { ok: true }, devices = 0, looking = false, session = null } = {}) {
  const sent = [];
  const inbox = [];
  const alerts = createWaitingAlerts({
    screenControl: { get: () => session, pendingRequests: () => [{ id: "enable-1", sessionId: "a" }] },
    notifier: { notify: async (message) => { sent.push(message); return system; }, open: async () => {}, idleMs: async () => null },
    inboxNotify: async (entry) => { inbox.push(entry); return { devices }; },
    nameOf: () => "Atlas", ownerIsLooking: () => looking, localOrigin: () => "http://localhost:4242", isEnabled: () => true, raiseDelayMs: 1_000_000,
  });
  return { alerts, sent, inbox };
}

test("with every channel down the agent is told to say it; one working channel is enough", async (t) => {
  for (const [options, reached] of [[{ system: { ok: false, reason: "missing" } }, false], [{ system: { ok: false }, devices: 1 }, true], [{ system: { ok: false }, looking: true }, true], [{}, true]]) {
    const { alerts } = build(options);
    t.after(() => alerts.close());
    const result = await alerts.enable("a");
    assert.equal(result.reached, reached, JSON.stringify(options));
    assert.deepEqual(await unreached(result), reached ? {} : { notAlerted: true });
  }
});

test("the alert goes past a page in use, to the last Noyau page seen and in its language", async (t) => {
  const { alerts, sent, inbox } = build();
  t.after(() => alerts.close());
  alerts.notePage({ origin: "https://noyau.example.net", language: "fr" });
  alerts.notePage({ origin: "javascript:x", language: "xx" });
  await alerts.enable("a");
  assert.equal(sent[0].url, "https://noyau.example.net/?session=a");
  assert.equal(sent[0].body, "Atlas demande à contrôler cet ordinateur.");
  assert.equal(inbox[0].ignoreInUse, true);
});

test("a question of an agent that does not drive the screen adds nothing", () => {
  const { alerts } = build();
  assert.equal(alerts.question("a", { id: "q", question: "?" }, "/x"), null);
  assert.equal(alerts.review("a", { id: "r", title: "t" }, "/x"), null);
});
