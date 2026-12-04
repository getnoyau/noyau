// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { ContextAutoCompact, sanitizeContextCompact, terminalDraft } from "../apps/server/context-autocompact.js";
import { newAutonomy } from "../apps/server/autonomy.js";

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

test("a Claude measure flagged estimated still counts, it comes from the transcript", async () => {
  const { service, state } = harness(); state.usage.estimated = true; await service.tick(); assert.equal(state.sent.length, 1);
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

test("leaves dormant agents, mission agents, and unbound sessions alone", async () => {
  const dormant = harness(); dormant.state.usage.lastActivityMs = START - 3 * 60 * MIN; await dormant.service.tick(); assert.deepEqual(dormant.state.sent, []);
  const mission = harness({ autonomy: newAutonomy({ mission: { text: "Surveille les liens du site chaque jour" }, level: "eco" }, START) }); await mission.service.tick(); assert.deepEqual(mission.state.sent, []);
  const unbound = harness({ transcriptPath: null }); await unbound.service.tick(); assert.deepEqual(unbound.state.sent, []);
});

test("does not retry until the measure actually grows", async () => {
  const { service, state, clock } = harness();
  await service.tick();
  clock.now += 10 * MIN; state.usage.lastActivityMs = clock.now - 2 * MIN;
  await service.tick();
  assert.equal(state.sent.length, 1);
  state.usage.usedTokens = 400_000;
  await service.tick();
  assert.equal(state.sent.length, 2);
});

test("spaces compactions between agents", async () => {
  const { service, state, store, clock } = harness();
  await service.tick();
  await store.set("a", { ...store.get("a"), autoCompactState: null });
  clock.now += MIN;
  state.usage.lastActivityMs = clock.now - 2 * MIN;
  await service.tick();
  assert.equal(state.sent.length, 1);
  clock.now += 3 * MIN;
  state.usage.lastActivityMs = clock.now - 2 * MIN;
  await service.tick();
  assert.equal(state.sent.length, 2);
});

test("central setting can be off, an agent override still applies, and bounds are enforced", async () => {
  const off = harness({}, { enabled: false, thresholdTokens: 250_000 }); await off.service.tick(); assert.deepEqual(off.state.sent, []);
  const own = harness({ autoCompactTokens: 100_000 }, { enabled: false, thresholdTokens: 250_000 }); await own.service.tick(); assert.equal(own.state.sent.length, 1);
  assert.deepEqual(sanitizeContextCompact({ enabled: true, thresholdTokens: 250000 }), { enabled: true, thresholdTokens: 250000 });
  assert.throws(() => sanitizeContextCompact({ thresholdTokens: 10 }), { publicCode: "compact-threshold-invalid" });
  assert.throws(() => sanitizeContextCompact({ thresholdTokens: "x" }), { publicCode: "compact-threshold-invalid" });
  assert.equal(sanitizeContextCompact({ thresholdTokens: 300000 }).enabled, false, "off on a fresh install: engines keep their own compaction");
});

test("spots a draft in the terminal composer", () => {
  assert.equal(terminalDraft("● réponse\n──\n❯ \n──\n  [TERSE]\n"), false);
  assert.equal(terminalDraft("● réponse\n──\n❯ brouillon\n──\n"), true);
  assert.equal(terminalDraft("› brouillon codex\n\n gpt-5 high\n"), true);
  assert.equal(terminalDraft("• OK\n  Worked for 2s • 11:06 AM\n› Ask Codex to do anything\n"), false);
  assert.equal(terminalDraft("  OK\n──\n>\n──\n? for shortcuts   Gemini 3.8 Flash · medium\n"), false);
  assert.equal(terminalDraft("  OK\n──\n> brouillon\n──\n? for shortcuts\n"), true);
});

test("draft: a command already sent above the field is not one", async () => {
  const { terminalDraft } = await import("../apps/server/context-autocompact.js");
  const rule = "─".repeat(40);
  assert.equal(terminalDraft(["❯ /usage", "  ⎿  Settings dialog dismissed", rule, "❯ ", rule, "  ⏵⏵ bypass permissions on"].join("\n")), false);
  assert.equal(terminalDraft(["● fini", rule, "❯ texte en cours", rule, "  ⏵⏵ bypass permissions on"].join("\n")), true);
  assert.equal(terminalDraft(["● fini", rule, "❯ ", "  suite de ligne", rule].join("\n")), true);
  assert.equal(terminalDraft(["› Ask Codex to do anything"].join("\n")), false);
  assert.equal(terminalDraft(["› écrit"].join("\n")), true);
});

test("draft: Claude's dimmed suggestion is not one", () => {
  const rule = "─".repeat(40);
  assert.equal(terminalDraft([rule, "\x1b[39m❯ \x1b[2mok, attends les traductions\x1b[0m", rule].join("\n")), false);
  assert.equal(terminalDraft([rule, "\x1b[39m❯ vrai texte\x1b[0m", rule].join("\n")), true);
});
