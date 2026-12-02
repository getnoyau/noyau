// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { boundSource, ContextAutoFresh } from "../server/context-autofresh.js";
import { replaceContext, freshStartPrompt } from "../server/fresh-start.js";
import { newAutonomy } from "../server/autonomy.js";

const START = Date.parse("2026-11-02T10:00:00Z");
const MIN = 60_000;
const SATURATED = { contextPercent: 3, remainingTokens: 6000 };
const HEALTHY = { contextPercent: 60, remainingTokens: 120000 };

function memoryStore(data = {}) {
  return { data, get: (id) => data[id] || null, all: () => data, async set(id, value) { data[id] = value; }, async remove(id) { delete data[id]; } };
}

function harness(entry = {}) {
  const clock = { now: START };
  const store = memoryStore({ "noyau-a": { name: "A", assistant: "claude", agentSessionId: "s1", transcriptPath: "/x/s1.jsonl", ...entry } });
  const state = { usage: SATURATED, blocked: false, fresh: [], notified: [], measured: 0, blockerCalls: 0 };
  const service = new ContextAutoFresh({
    store, now: () => clock.now, log: {},
    list: async () => [{ id: "noyau-a" }],
    measure: async () => { state.measured += 1; return state.usage; },
    blocker: async () => { state.blockerCalls += 1; return state.blocked; },
    fresh: async (id) => { state.fresh.push(id); },
    notify: async (target, title) => { state.notified.push(title); },
  });
  return { clock, store, state, service };
}

test("saturé et libre: une relance", async () => {
  const { service, state, store } = harness();
  await service.tick();
  assert.deepEqual(state.fresh, ["noyau-a"]);
  assert.ok(store.get("noyau-a").autoFreshState.lastAt);
});

test("en dessous de saturé: rien, et aucune vérification coûteuse", async () => {
  const { service, state } = harness();
  state.usage = HEALTHY;
  await service.tick();
  state.usage = { contextPercent: 10, remainingTokens: 20000 };
  await service.tick();
  state.usage = null;
  await service.tick();
  assert.equal(state.fresh.length, 0);
  assert.equal(state.blockerCalls, 0);
});

test("non lié à son transcript: ni mesure ni relance", async () => {
  const claude = harness({ agentSessionId: "s1", transcriptPath: "/x/autre.jsonl" });
  await claude.service.tick();
  assert.equal(claude.state.measured, 0);
  assert.equal(boundSource({ assistant: "codex" }), null);
  assert.equal(boundSource({ assistant: "codex", threadId: "t" }), "t");
  assert.equal(boundSource({ assistant: "antigravity", conversationId: "c" }), "c");
  assert.equal(boundSource({ assistant: "shell" }), null);
});

test("tour en cours, attente de réponse, sous-agent, brouillon: réévalué plus tard, sans consommer la relance", async () => {
  const { service, state, store } = harness();
  state.blocked = true;
  await service.tick();
  assert.equal(state.fresh.length, 0);
  assert.equal(store.get("noyau-a").autoFreshState, undefined);
  state.blocked = false;
  await service.tick();
  assert.equal(state.fresh.length, 1);
});

test("bascule ou transition de contexte en cours: pas de relance", async () => {
  for (const entry of [{ migrationState: "summarizing" }, { contextTransition: { kind: "fresh" } }]) {
    const { service, state } = harness(entry);
    await service.tick();
    assert.equal(state.fresh.length, 0);
  }
});

test("anti-boucle: une relance par heure, notification une seule fois, compteur persistant", async () => {
  const { service, state, store, clock } = harness();
  await service.tick();
  clock.now += 10 * MIN;
  await service.tick();
  await service.tick();
  assert.equal(state.fresh.length, 1);
  assert.equal(state.notified.length, 1);
  // Nouveau service = serveur redémarré: l'état vient du store.
  const restarted = new ContextAutoFresh({ store, now: () => clock.now, log: {}, list: service.list, measure: service.measure, blocker: service.blocker, fresh: service.fresh, notify: service.notify });
  await restarted.tick();
  assert.equal(state.fresh.length, 1);
  assert.equal(state.notified.length, 1);
  clock.now += 51 * MIN;
  await restarted.tick();
  assert.equal(state.fresh.length, 2);
  clock.now += MIN;
  await restarted.tick();
  assert.equal(state.notified.length, 2, "nouvelle relance, nouvelle notification possible");
});

test("réglage par agent: activé par défaut, désactivable", async () => {
  const off = harness({ autoFresh: false });
  await off.service.tick();
  assert.equal(off.state.measured, 0);
  assert.equal(off.state.fresh.length, 0);
});

test("agent de mission: pas de relance hors plafond, le cycle suivant repart à neuf", async () => {
  const mission = harness({ autonomy: newAutonomy({ mission: { text: "M" } }) });
  await mission.service.tick();
  assert.equal(mission.state.fresh.length, 0);
  const plain = harness({ autonomy: newAutonomy({}) });
  await plain.service.tick();
  assert.equal(plain.state.fresh.length, 1);
});

test("terminal et Claude Design: jamais concernés; agent tout juste relancé: attend", async () => {
  for (const entry of [{ assistant: "shell" }, { assistant: "claude-design" }]) {
    const { service, state } = harness(entry);
    await service.tick();
    assert.equal(state.fresh.length, 0);
  }
  const started = harness({ restoredAt: new Date(START - 10_000).toISOString() });
  await started.service.tick();
  assert.equal(started.state.fresh.length, 0);
});

test("échec de la relance: l'heure reste comptée, pas de boucle", async () => {
  const { service, store, state, clock } = harness();
  service.fresh = async () => { state.fresh.push("x"); throw new Error("échec"); };
  await service.tick();
  clock.now += MIN;
  await service.tick();
  assert.equal(state.fresh.length, 1);
  assert.ok(store.get("noyau-a").autoFreshState.lastAt);
});

test("replaceContext: bandeau auto distinct, reprise postée une fois, sans historique dans le prompt d'un cycle", async () => {
  const store = memoryStore({ "noyau-a": { name: "A", assistant: "claude", cwd: "/tmp", agentSessionId: "s1", transcriptPath: "/x/s1.jsonl", threadId: "t", contextEvents: [] } });
  const submitted = [];
  const tmux = { restartAgent: async (options) => { assert.equal(options.resume, false); }, capture: async () => "", submit: async (id, text) => { submitted.push(text); } };
  const { delivered } = await replaceContext({ id: "noyau-a", tmux, store, messages: [{ direction: "in", text: "X" }], paneState: () => "available", auto: true, wait: async () => {}, buildPrompt: () => "[Mission] Cycle" });
  assert.equal(store.get("noyau-a").contextTransition.auto, true);
  assert.equal(store.get("noyau-a").agentSessionId, undefined);
  assert.equal(store.get("noyau-a").conversationHistory.length, 1);
  await delivered;
  assert.deepEqual(submitted, ["[Mission] Cycle"]);
  assert.equal(store.get("noyau-a").contextTransition, null);
  assert.equal(store.get("noyau-a").contextEvents[0].auto, true);
  assert.equal(store.get("noyau-a").contextEvents[0].kind, "fresh");
});

test("relance manuelle: événement sans auto, même prompt de reprise", async () => {
  const store = memoryStore({ "noyau-a": { name: "A", assistant: "codex", cwd: "/tmp" } });
  const tmux = { restartAgent: async () => {}, capture: async () => "", submit: async () => {} };
  const { delivered } = await replaceContext({ id: "noyau-a", tmux, store, messages: [], paneState: () => "available", wait: async () => {}, buildPrompt: () => freshStartPrompt({ messages: [] }) });
  await delivered;
  assert.equal(store.get("noyau-a").contextEvents[0].auto, undefined);
});

test("un agent dormant n'est pas relancé, même saturé", async () => {
  const { service, state, clock } = harness();
  state.usage = { ...SATURATED, lastActivityMs: clock.now - 3 * 60 * MIN };
  await service.tick();
  assert.deepEqual(state.fresh, []);
  state.usage = { ...SATURATED, lastActivityMs: clock.now - 10 * MIN };
  await service.tick();
  assert.deepEqual(state.fresh, ["noyau-a"]);
});

test("plusieurs agents saturés repartent un par un", async () => {
  const { service, state, store, clock } = harness();
  await store.set("noyau-b", { name: "B", assistant: "claude", agentSessionId: "s2", transcriptPath: "/x/s2.jsonl" });
  service.list = async () => [{ id: "noyau-a" }, { id: "noyau-b" }];
  await service.tick();
  assert.deepEqual(state.fresh, ["noyau-a"]);
  clock.now += 6 * MIN;
  await service.tick();
  assert.deepEqual(state.fresh, ["noyau-a", "noyau-b"]);
});

test("une fenêtre de contexte inconnue ne déclenche jamais de relance", async () => {
  const { service, state } = harness();
  state.usage = { contextPercent: null, remainingTokens: null };
  await service.tick();
  assert.deepEqual(state.fresh, []);
});
