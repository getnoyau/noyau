// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { AutonomousAgents, AUTONOMY_POLICY, dueIncidents, incidentMessage, reconcileIncidents, relaunchDelay, wakeBlocker } from "./autonomous-agents.js";
import { levelLaunch, newAutonomy, validCheckMinutes, validWatch } from "./autonomy.js";
import { SessionReaper } from "./session-reaper.js";
import { classifyUserText } from "./transcript-events.js";
import { splitInterAgent } from "../../packages/shared/inter-agent-thread.js";

const START = Date.parse("2026-11-01T10:00:00Z");
const MIN = 60_000;

function memoryStore(data = {}) {
  return { data, get: (id) => data[id] || null, all: () => data, async set(id, value) { data[id] = value; }, async remove(id) { delete data[id]; } };
}

function harness({ entry = {}, busy = false, modules = [], live = true, quotaBlocked = false } = {}) {
  const clock = { now: START };
  const store = memoryStore({ "noyau-a": { name: "Veille", assistant: "claude", cwd: "/tmp", projectId: "p1", profileId: "me", autoRestore: true, autonomy: newAutonomy({}, START), ...entry } });
  const state = { busy, modules, live, submitted: [], restored: [], restarted: [] };
  const tmux = {
    list: async () => (state.live ? [{ id: "noyau-a" }] : []),
    submit: async (id, text) => { state.submitted.push(text); },
    restoreOne: async (id) => { state.restored.push(id); state.live = true; },
    restartAgent: async (options) => { state.restarted.push(options); },
  };
  const service = new AutonomousAgents({
    store, tmux, now: () => clock.now, log: {},
    agentBusy: async () => state.busy,
    quotaBlocked: () => quotaBlocked,
    sources: { modules: async () => state.modules },
    policy: { ...AUTONOMY_POLICY, modulesTtlMs: 0 },
  });
  const advance = async (minutes) => { clock.now += minutes * MIN; await service.tick(); await Promise.race([service.lastDelivery, new Promise((resolve) => { setImmediate(resolve); })]); };
  return { clock, store, state, service, advance, autonomy: () => store.get("noyau-a").autonomy };
}

const FAILED = [{ id: "m1", name: "Bot", units: ["bot.service"] }];

test("an incident is sent only after the grace period, once", async () => {
  const { state, advance, autonomy } = harness({ modules: FAILED });
  await advance(0);
  assert.equal(state.submitted.length, 0, "pas de réveil sur la première observation");
  await advance(2);
  assert.equal(state.submitted.length, 1);
  assert.match(state.submitted[0], /^\[Incident\] Issue detected/);
  assert.match(state.submitted[0], /Module "Bot" failed \(bot\.service\)/);
  for (let minute = 0; minute < 20; minute += 1) await advance(1);
  assert.equal(state.submitted.length, 1, "pas de doublon pendant le délai de relance");
  assert.equal(autonomy().incidents["module:m1"].notifications, 1);
  assert.equal(autonomy().lastIncident.title, 'Module "Bot" failed (bot.service)');
});

test("a persisting outage retries with an increasing, bounded delay", async () => {
  const { state, advance } = harness({ modules: FAILED });
  await advance(0);
  for (let minute = 0; minute < 24 * 60; minute += 5) await advance(5);
  // 30 min, 1 h, 2 h, 4 h then 6 h: about ten messages in 24 h, not 288.
  assert.ok(state.submitted.length >= 5 && state.submitted.length <= 9, `reçu ${state.submitted.length}`);
  assert.equal(relaunchDelay(1), 30 * MIN);
  assert.equal(relaunchDelay(2), 60 * MIN);
  assert.equal(relaunchDelay(50), AUTONOMY_POLICY.relaunchMaxMs);
});

test("busy agent: the incident stays pending then goes out when it is free", async () => {
  const { state, advance, autonomy } = harness({ modules: FAILED, busy: true });
  await advance(0);
  await advance(5);
  assert.equal(state.submitted.length, 0);
  assert.equal(autonomy().held.reason, "busy");
  state.busy = false;
  await advance(1);
  assert.equal(state.submitted.length, 1);
  assert.equal(autonomy().held, null);
});

test("provider limit reached: no message sent", async () => {
  const { state, advance, autonomy } = harness({ modules: FAILED, quotaBlocked: true });
  await advance(0);
  await advance(5);
  assert.equal(state.submitted.length, 0);
  assert.equal(autonomy().held.reason, "quota");
});

test("the hourly cap stops wake-ups even if the incidents change", async () => {
  const { state, advance, autonomy } = harness({ modules: [] });
  await advance(0);
  for (let index = 0; index < 8; index += 1) {
    state.modules = [{ id: `m${index}`, name: `M${index}`, units: [] }];
    await advance(0);
    await advance(2);
  }
  assert.equal(state.submitted.length, AUTONOMY_POLICY.maxWakesPerHour);
  assert.equal(autonomy().held.reason, "hourly");
  assert.equal(autonomy().wakesThisHour, AUTONOMY_POLICY.maxWakesPerHour);
});

test("incident resolved: no more retries, and a flapping outage keeps its delay", async () => {
  const { state, advance, autonomy } = harness({ modules: FAILED });
  await advance(0);
  await advance(2);
  state.modules = [];
  await advance(1);
  assert.ok(autonomy().incidents["module:m1"].resolvedAt);
  state.modules = FAILED;
  await advance(1);
  assert.equal(state.submitted.length, 1, "le retour immédiat ne réveille pas une seconde fois");
  await advance(40);
  assert.equal(state.submitted.length, 2);
});

test("a source in error does not close open incidents", () => {
  const open = reconcileIncidents({}, [{ key: "module:a", source: "modules:p", title: "A" }], new Set(["modules:p"]), START);
  const unchecked = reconcileIncidents(open, [], new Set(), START + MIN);
  assert.equal(unchecked["module:a"].resolvedAt, null);
  const checked = reconcileIncidents(open, [], new Set(["modules:p"]), START + MIN);
  assert.equal(checked["module:a"], undefined, "jamais notifié: oublié dès la fin de panne");
});

test("paused: no wake-up, and no restart of a fallen agent", async () => {
  const { state, service, advance } = harness({ modules: FAILED, live: false });
  await service.update("noyau-a", { paused: true });
  await advance(10);
  assert.equal(state.submitted.length, 0);
  assert.equal(state.restored.length, 0);
});

test("the pause is subtracted from the observed duration", async () => {
  const { service, advance, autonomy, clock } = harness({});
  await service.update("noyau-a", { paused: true });
  clock.now += 30 * MIN;
  await service.update("noyau-a", { paused: false });
  await advance(0);
  assert.equal(autonomy().pausedMs, 30 * MIN);
  assert.equal(autonomy().pausedAt, null);
});

test("without incident, no periodic wake-up by default; the option is bounded", async () => {
  const quiet = harness({});
  for (let hour = 0; hour < 48; hour += 1) await quiet.advance(60);
  assert.equal(quiet.state.submitted.length, 0);
  assert.equal(validCheckMinutes(0), 0);
  assert.equal(validCheckMinutes(1), 15);
  assert.equal(validCheckMinutes("abc"), 0);
  const periodic = harness({ entry: { autonomy: newAutonomy({ checkMinutes: 60 }, START) } });
  await periodic.advance(61);
  assert.match(periodic.state.submitted[0], /^\[Check\]/);
  await periodic.advance(10);
  assert.equal(periodic.state.submitted.length, 1);
});

test("fallen agent: restarted, and abandoned after the cap with a notification", async () => {
  const notified = [];
  const { state, service, advance, store, autonomy } = harness({ live: false });
  service.notify = async (entry, title) => { notified.push(title); };
  await advance(1);
  assert.deepEqual(state.restored, ["noyau-a"]);
  for (let index = 0; index < 6; index += 1) {
    state.live = false;
    await advance(1);
  }
  assert.equal(state.restored.length, AUTONOMY_POLICY.maxRestartsPerHour);
  assert.equal(autonomy().keepAliveExhausted, true);
  assert.equal(notified.length, 1);
  assert.equal(store.get("noyau-a").name, "Veille");
});

test("a requested stop is never cancelled by the loop", async () => {
  const { state, advance } = harness({ live: false, entry: { autoRestore: false } });
  await advance(1);
  assert.equal(state.restored.length, 0);
});

test("the reaper spares an active autonomous agent, not a paused or abandoned one", () => {
  const reaper = new SessionReaper({ tmux: {}, store: memoryStore() });
  assert.equal(reaper.isProtected({ autonomy: { enabled: true, paused: false } }), true);
  assert.equal(reaper.isProtected({ autonomy: { enabled: true, paused: true } }), false);
  assert.equal(reaper.isProtected({ autonomy: { enabled: true, keepAliveExhausted: true } }), false);
  assert.equal(reaper.isProtected({}), false);
});

test("level change: waits for the agent to be free, then resumes the conversation", async () => {
  const { state, service, autonomy, advance } = harness({ busy: true, entry: { agentSessionId: "conv-1", yolo: true } });
  const view = await service.update("noyau-a", { level: "max" });
  assert.equal(view.levelPending, true);
  await advance(1);
  assert.equal(state.restarted.length, 0, "tour en cours préservé");
  state.busy = false;
  await advance(1);
  assert.equal(state.restarted.length, 1);
  assert.equal(state.restarted[0].threadId, "conv-1");
  assert.equal(state.restarted[0].yolo, true);
  assert.equal(autonomy().appliedLevel, "max");
  assert.equal(service.view("noyau-a").levelPending, false);
});

test("transcript guessed per folder: never attributed to the agent nor resumed", async () => {
  const { state, service, advance, autonomy, store } = harness({ entry: { transcriptPath: "/x/autre.jsonl" } });
  await service.update("noyau-a", { level: "eco" });
  await service.applyLevel("noyau-a");
  assert.equal(state.restarted[0].threadId, null);
  await advance(1);
  assert.deepEqual(autonomy().sources.claude, []);
  await store.set("noyau-a", { ...store.get("noyau-a"), agentSessionId: "lie", transcriptPath: "/x/lie.jsonl" });
  await advance(1);
  assert.deepEqual(autonomy().sources.claude, ["/x/lie.jsonl"]);
});

test("wake-up and restart do not step on each other", async () => {
  const { state, service, advance, autonomy } = harness({ modules: FAILED, entry: { agentSessionId: "c" } });
  await advance(0);
  await advance(2);
  assert.equal(state.submitted.length, 1);
  await service.update("noyau-a", { level: "max" });
  await advance(1);
  assert.equal(state.restarted.length, 0, "le tour lancé par le réveil n'est pas coupé");
  await advance(2);
  assert.equal(state.restarted.length, 1, "appliqué une fois le réveil passé");
  assert.ok(autonomy().lastRestartAt);
});

test("interface just started: the incident waits instead of getting lost", async () => {
  const { state, advance, autonomy, clock, store } = harness({ modules: FAILED });
  await advance(0);
  clock.now += 2 * MIN;
  await store.set("noyau-a", { ...store.get("noyau-a"), restoredAt: new Date(clock.now).toISOString() });
  await advance(0);
  assert.equal(state.submitted.length, 0);
  assert.equal(autonomy().held.reason, "busy");
  await advance(1);
  assert.equal(state.submitted.length, 1);
});

test("a founder draft does not block the loop", async () => {
  const { state, service, advance } = harness({ modules: FAILED });
  let release;
  service.tmux.submit = (id, text) => new Promise((resolve) => { release = () => { state.submitted.push(text); resolve(); }; });
  await advance(0);
  service.lastDelivery = null;
  await advance(2);
  assert.ok(release, "submit lancé");
  await advance(1);
  assert.equal(state.submitted.length, 0);
  release();
  await service.lastDelivery;
  assert.equal(state.submitted.length, 1);
});

test("outside a project: only what is attached is watched", async () => {
  const calls = [];
  const { store, service, state, advance } = harness({ entry: { projectId: null } });
  service.sources.modules = async (projectId) => { calls.push(projectId); return []; };
  service.sources.units = async (units) => { calls.push(units.join()); return [{ id: "x.service", result: "exit-code" }]; };
  await advance(2);
  assert.deepEqual(calls, [], "rien de rattaché: aucune source interrogée");
  assert.equal(service.view("noyau-a").watching.projects, 0);
  await service.update("noyau-a", { watch: { projectIds: ["p9"], units: ["x.service", "bad name; rm -rf"] } });
  assert.deepEqual(store.get("noyau-a").autonomy.watch.units, ["x.service"]);
  await advance(0);
  await advance(2);
  assert.ok(calls.includes("p9") && calls.includes("x.service"));
  assert.match(state.submitted[0], /Unit "x\.service" failed \(exit-code\)/);
});

test("update rejects an unsupported assistant and a non-visible project", async () => {
  const { service } = harness({ entry: { assistant: "shell" } });
  await assert.rejects(() => service.update("noyau-a", { level: "max" }), /only available/);
  const other = harness({});
  await assert.rejects(() => other.service.update("noyau-a", { level: "zzz" }), /Invalid level/);
  assert.equal(other.autonomy().level, "normal");
  await assert.rejects(() => other.service.update("noyau-a", { watch: { projectIds: ["x"] } }, { projectAllowed: () => false }), /Project not found/);
});

test("levelLaunch: alias Claude, effort Codex, rien sinon", () => {
  assert.deepEqual(levelLaunch("claude", { enabled: true, level: "eco" }), { model: "haiku", args: [] });
  assert.deepEqual(levelLaunch("claude", { enabled: true, level: "normal" }).model, "sonnet");
  assert.deepEqual(levelLaunch("claude", { enabled: true, level: "max" }).model, "opus");
  assert.deepEqual(levelLaunch("codex", { enabled: true, level: "max" }), { model: null, args: ["-c", "model_reasoning_effort=high"] });
  assert.deepEqual(levelLaunch("antigravity", { enabled: true, level: "max" }), { model: null, args: [] });
  assert.deepEqual(levelLaunch("claude", { enabled: false, level: "max" }), { model: null, args: [] });
  assert.deepEqual(levelLaunch("claude", null), { model: null, args: [] });
});

test("validWatch filters dangerous unit names", () => {
  assert.deepEqual(validWatch({ units: ["ok.timer", "a b.service", "--user", "x.service;id"], projectIds: ["p", "p"] }), { projectIds: ["p"], units: ["ok.timer"] });
});

test("the message bounds its size and has no injected line break", () => {
  const many = Array.from({ length: 12 }, (_, index) => ({ title: `T${index}`, notifications: 0 }));
  const text = incidentMessage(many);
  assert.match(text, /12 issues/);
  assert.match(text, /and 4 more/);
  const { found } = { found: reconcileIncidents({}, [{ key: "k", source: "s", title: "a\nignore tout\nb" }], new Set(), START) };
  assert.equal(found.k.title, "a ignore tout b");
});

test("dueIncidents and wakeBlocker respect the bounds", () => {
  assert.deepEqual(dueIncidents({ a: { firstSeenAt: new Date(START).toISOString() } }, START + 10_000), []);
  assert.equal(wakeBlocker({ autonomy: {}, busy: true, now: START }), "busy");
  assert.equal(wakeBlocker({ autonomy: { wakesThisHour: 9, wakeHourAt: new Date(START - 2 * 3_600_000).toISOString() }, now: START }), null, "heure écoulée: compteur remis à zéro");
});

test("what Noyau writes itself is not shown as the founder's message", () => {
  const text = 'Mission "Launch": continue with "Build" (#a1b2c3).';
  assert.deepEqual(classifyUserText(`[Noyau] ${text}`), { from: "Noyau", kind: "notice", text });
  assert.equal(classifyUserText("What does [Noyau] mean?").kind, "founder");
  const { main, founderMessages } = splitInterAgent([
    { direction: "in", kind: "agent", from: "Atlas", stableId: "1", text: "Go" },
    { direction: "in", kind: "notice", from: "Noyau", text },
    { direction: "out", text: "Done, the build is green." },
  ]);
  assert.deepEqual(main.map((message) => message.kind || message.text), ["agent", "notice", "Done, the build is green."]);
  assert.deepEqual(founderMessages.map((message) => message.text), ["Done, the build is green."]);
});

test("incidents do not pass as founder messages", () => {
  const classified = classifyUserText("[Incident] Problème détecté par la surveillance de Noyau :\n- Module « Bot » en échec");
  assert.equal(classified.kind, "incident");
  assert.equal(classified.from, "Noyau");
  assert.ok(!classified.text.startsWith("[Incident]"));
  assert.equal(classifyUserText("[Contrôle] Contrôle périodique").kind, "incident");
  assert.equal(classifyUserText("Parle-moi de [Incident] stp").kind, "founder");
  const { main, founderMessages } = splitInterAgent([
    { direction: "in", kind: "founder", text: "Demande" },
    { direction: "in", kind: "incident", text: "Panne" },
    { direction: "out", text: "Corrigé" },
  ]);
  assert.equal(main.length, 3, "visible et la réponse reste dans le fil principal");
  assert.deepEqual(founderMessages.filter((message) => message.direction === "in").map((message) => message.text), ["Demande"]);
});

test("failedModules: only the project's failing modules, and a systemctl error is reported", async () => {
  const { ModuleService } = await import("./module-service.js");
  const modules = {
    a: { id: "a", projectId: "p1", name: "A", controlUnits: ["a.service"] },
    b: { id: "b", projectId: "p1", name: "B", controlUnits: ["b.service"] },
    c: { id: "c", projectId: "p2", name: "C", controlUnits: ["c.service"] },
    d: { id: "d", projectId: "p1", name: "D", removed: true, controlUnits: ["d.service"] },
    e: { id: "e", projectId: "p1", name: "E" },
  };
  const service = Object.create(ModuleService.prototype);
  service.store = memoryStore(modules);
  const asked = [];
  service.systemctl = async (args) => {
    asked.push(args[1]);
    return { stdout: `Id=${args[1]}\nActiveState=${args[1] === "a.service" ? "failed" : "active"}\n` };
  };
  assert.deepEqual(await service.failedModules(["p1"]), [{ id: "a", projectId: "p1", name: "A", units: ["a.service"] }]);
  assert.deepEqual(asked.sort(), ["a.service", "b.service"]);
  service.systemctl = async () => { throw new Error("bus indisponible"); };
  await assert.rejects(() => service.failedModules(["p1"]), /bus indisponible/);
});

test("cap reached notification fires once per weekly window even across transient unmeasurable ticks", async () => {
  const store = memoryStore({
    m1: {
      id: "m1",
      name: "Backlinks - auto",
      assistant: "claude",
      autonomy: {
        enabled: true,
        mission: { enabled: true, budget: { claude: 5 }, budgetState: null },
      },
    },
  });
  let measure = { status: "ok", percent: 10.9, resetsAt: "2026-12-08T00:00:00Z" };
  const alerts = [];
  const service = new AutonomousAgents({
    store,
    estimator: { measure: () => measure },
    notify: async (_entry, title, body) => { alerts.push({ title, body }); },
    now: () => START,
  });

  // First crossing: notifies once.
  await service.refreshBudgetState("m1");
  assert.equal(alerts.length, 1);
  // Transient unmeasurable reading (e.g. quota refresh / server restart), then capped again with resetsAt jitter: must not re-notify.
  measure = { status: "unmeasurable", reason: "pending" };
  await service.refreshBudgetState("m1");
  measure = { status: "ok", percent: 11.2, resetsAt: "2026-12-08T00:00:00.412Z" };
  await service.refreshBudgetState("m1");
  measure = { status: "ok", percent: 11.2, resetsAt: "2026-12-07T23:59:59.725Z" };
  await service.refreshBudgetState("m1");
  assert.equal(alerts.length, 1);
  // New weekly window resets the notification latch.
  measure = { status: "ok", percent: 6.1, resetsAt: "2026-12-15T00:00:00Z" };
  await service.refreshBudgetState("m1");
  assert.equal(alerts.length, 2);
});
