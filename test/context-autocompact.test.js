// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { ContextAutoCompact, terminalDraft } from "../apps/server/context-autocompact.js";

const START = Date.parse("2026-11-02T10:00:00Z");
const MIN = 60_000;

function harness(entry = {}, config = { enabled: true, thresholdTokens: 250_000 }) {
  const clock = { now: START };
  const data = { a: { name: "A", assistant: "claude", agentSessionId: "s1", transcriptPath: "/x/s1.jsonl", ...entry } };
  const store = { get: (id) => data[id] || null, async set(id, value) { data[id] = value; } };
  const state = { usage: { usedTokens: 300_000, lastActivityMs: START - 5 * MIN }, blocked: false, pane: "", sent: [] };
  const service = new ContextAutoCompact({
    store, now: () => clock.now, log: {}, config: () => config,
    list: async () => [{ id: "a" }],
    measure: async () => state.usage,
    blocker: async () => state.blocked,
    pane: async () => state.pane,
    submit: async (id, command) => { state.sent.push(command); if (state.fail) throw new Error("x"); },
  });
  return { clock, store, state, service };
}

test("compacts an idle agent above the threshold and marks the conversation", async () => {
  const { service, state, store } = harness();
  await service.tick();
  assert.deepEqual(state.sent, ["/compact"]);
  const entry = store.get("a");
  assert.equal(entry.autoCompactState.before, 300_000);
  assert.equal(entry.contextEvents[0].kind, "compact");
});

test("never touches an agent below the threshold, working, or with pending input", async () => {
  const below = harness(); below.state.usage.usedTokens = 249_999; await below.service.tick(); assert.deepEqual(below.state.sent, []);
  const busy = harness(); busy.state.blocked = true; await busy.service.tick(); assert.deepEqual(busy.state.sent, []);
  assert.equal(busy.store.get("a").autoCompactState, undefined);
  const justDone = harness(); justDone.state.usage.lastActivityMs = START - 30_000; await justDone.service.tick(); assert.deepEqual(justDone.state.sent, []);
  const draft = harness(); draft.state.pane = "──\n❯ texte pas encore envoyé\n──\n"; await draft.service.tick(); assert.deepEqual(draft.state.sent, []);
  const moving = harness({ contextTransition: { kind: "fresh" } }); await moving.service.tick(); assert.deepEqual(moving.state.sent, []);
  const fresh = harness(); fresh.state.usage.usedTokens = 0; fresh.state.usage.estimated = true; await fresh.service.tick(); assert.deepEqual(fresh.state.sent, []);
  const unknown = harness(); unknown.state.usage = { usedTokens: null, lastActivityMs: START - 5 * MIN }; await unknown.service.tick(); assert.deepEqual(unknown.state.sent, []);
});

test("spots a draft in the terminal composer", () => {
  assert.equal(terminalDraft("● réponse\n──\n❯ \n──\n  [TERSE]\n"), false);
  assert.equal(terminalDraft("● réponse\n──\n❯ brouillon\n──\n"), true);
  assert.equal(terminalDraft("› brouillon codex\n\n gpt-5 high\n"), true);
  assert.equal(terminalDraft("• OK\n  Worked for 2s • 11:06 AM\n› Ask Codex to do anything\n"), false);
  assert.equal(terminalDraft("  OK\n──\n>\n──\n? for shortcuts   Gemini 3.8 Flash · medium\n"), false);
  assert.equal(terminalDraft("  OK\n──\n> brouillon\n──\n? for shortcuts\n"), true);
});
