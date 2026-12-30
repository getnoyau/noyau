// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import multer from "multer";
import { aiWorkerRoutes } from "./ai-workers.js";
import { storageRoutes } from "./storage.js";
import { powerRoutes } from "./power.js";
import { voiceRoutes } from "./voice.js";
import { createVoiceHolder } from "../voice-holder.js";
import { mapRoutes } from "./map.js";
import { moduleRoutes } from "./modules.js";
import { claudeAccountRoutes } from "./claude-accounts.js";
import { engineRoutes } from "./engines.js";
import { notificationRoutes } from "./notifications.js";
import { subscriptionRoutes } from "./subscriptions.js";
import { profileRoutes } from "./profiles.js";
import { publicAssetRoutes } from "./public-assets.js";
import { shareRoutes } from "./shares.js";
import { uploadRoutes } from "./uploads.js";
import { inboxRoutes } from "./inbox.js";
import { hashPassword } from "../security.js";
import { registerServerConfigRoutes } from "../server-config-routes.js";
import { closeServer, onTeardown, removeTempDir } from "../test-support/teardown.js";

// Routers moved out of server/index.js: same paths, same refusals, same answers as before the move.
async function serve(t, mount) {
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => {
    request.profile = { id: request.get("x-profile") || "alex" };
    if (request.get("x-api-token")) request.apiTokenId = "tok";
    if (request.get("x-agent")) request.agentSessionId = request.get("x-agent");
    next();
  });
  mount(app);
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  onTeardown(t, () => closeServer(server));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, { body, headers = {} } = {}) => {
    const form = body instanceof FormData;
    const response = await fetch(base + url, { method, headers: form ? headers : { "content-type": "application/json", ...headers }, body: form ? body : body ? JSON.stringify(body) : undefined });
    const text = await response.text();
    const json = (response.headers.get("content-type") || "").includes("json");
    return { status: response.status, headers: response.headers, data: text && json ? JSON.parse(text) : text || null };
  };
  return call;
}

test("the knowledge page list never takes a token from the address", async (t) => {
  const asked = [];
  const app = express();
  app.use((request, _response, next) => { request.profile = { id: "alex" }; next(); });
  app.use(moduleRoutes({
    assertModuleWritable: () => {},
    moduleService: { get: (id) => ({ id, knowledge: { provider: "notion" } }) },
    knowledgeService: { availablePages: async (id, options = {}) => { asked.push(options.token); return []; } },
  }));
  const server = app.listen(0, "127.0.0.1");
  onTeardown(t, () => closeServer(server));
  await new Promise((resolve) => server.once("listening", resolve));
  const reply = await fetch(`http://127.0.0.1:${server.address().port}/api/modules/m1/knowledge/pages?token=secret-value`);
  assert.equal(reply.status, 200);
  assert.deepEqual(asked, [undefined]);
});

test("AI workers: API tokens refused, agents read but never manage the registry, jobs carry the caller", async (t) => {
  const submitted = [];
  const aiWorkers = {
    listWorkers: async () => [{ id: "gpu" }], saveWorker: async (body) => ({ saved: body.id }), removeWorker: async () => ({ ok: true }),
    checkWorker: async (id) => ({ checked: id }), listJobs: async (profileId) => [{ profileId }], cancel: async () => ({ ok: true }),
    submit: async (job) => { submitted.push(job); return { id: "j1" }; },
    getJob: async (id) => ({ id }), publicJob: (job) => ({ ...job, public: true }), output: async () => Buffer.from("<svg/>"),
  };
  const sessions = new Map([["agent-1", { name: "Atlas", projectId: "p1" }]]);
  const call = await serve(t, (app) => app.use(aiWorkerRoutes({
    aiWorkers, sessions, projects: new Map([["p1", { name: "Projet" }]]), isAdmin: (id) => id === "alex",
    validSessionId: (id) => /^[\w-]+$/.test(id), sessionOwned: (profileId, id) => profileId === "alex" && sessions.has(id), svgSandbox: "sandbox",
  })));
  assert.equal((await call("GET", "/api/ai/workers", { headers: { "x-api-token": "1" } })).status, 403);
  assert.deepEqual((await call("GET", "/api/ai/workers")).data, { workers: [{ id: "gpu" }] });
  assert.equal((await call("POST", "/api/ai/workers", { body: { id: "w" } })).status, 200);
  assert.equal((await call("POST", "/api/ai/workers", { body: { id: "w" }, headers: { "x-agent": "agent-1" } })).status, 403);
  assert.equal((await call("DELETE", "/api/ai/workers/w", { headers: { "x-profile": "sam" } })).status, 403);
  assert.deepEqual((await call("POST", "/api/ai/workers/w/check")).data, { checked: "w" });
  await call("POST", "/api/ai/jobs", { body: { capability: "image" }, headers: { "x-noyau-caller": "agent-1" } });
  assert.deepEqual([submitted[0].agent, submitted[0].project, submitted[0].profileId], ["Atlas", "Projet", "alex"]);
  assert.deepEqual((await call("GET", "/api/ai/jobs/j1")).data, { id: "j1", public: true });
  const output = await call("GET", "/api/ai/jobs/j1/outputs/image.svg");
  assert.equal(output.headers.get("content-type"), "application/octet-stream");
  assert.equal(output.headers.get("content-security-policy"), "sandbox");
  assert.equal(output.headers.get("cache-control"), "no-store");
});

test("storage: machine-wide sizes and categories are for admins, cleanups by an admin are audited", async (t) => {
  const audit = [];
  const updates = [];
  const storageMaintenance = {
    view: async (scope) => ({ scope }),
    update: async (change) => {
      if (change.days === "invalid") throw Object.assign(new Error("Invalid duration."), { code: "INVALID_STORAGE_SETTINGS" });
      updates.push(change);
    },
    plan: async (scope) => ({ plan: scope }), publicRun: (run) => run,
    run: async ({ keys }) => ({ categories: (keys || []).map((key) => ({ key, done: true })) }),
  };
  const call = await serve(t, (app) => app.use(storageRoutes({
    storageUsage: { view: async ({ refresh }) => ({ refresh }) }, storageMaintenance,
    categories: [{ key: "logs", scope: "profile" }, { key: "builds", scope: "machine" }, { key: "sharedTrash" }, { key: "uploads" }, { key: "orphanTranscripts" }],
    isAdminRequest: (request) => request.profile.id === "alex", adminAudit: { record: async (entry) => { audit.push(entry); } },
  })));
  assert.equal((await call("GET", "/api/system/storage", { headers: { "x-profile": "sam" } })).status, 403);
  assert.deepEqual((await call("GET", "/api/system/storage?refresh=1")).data, { refresh: true });
  assert.deepEqual((await call("GET", "/api/storage/maintenance", { headers: { "x-profile": "sam" } })).data, { scope: { profileId: "sam", admin: false } });
  assert.equal((await call("PUT", "/api/storage/maintenance", { body: { key: "nope" } })).status, 400);
  assert.equal((await call("PUT", "/api/storage/maintenance", { body: { key: "builds", days: 3 }, headers: { "x-profile": "sam" } })).status, 403);
  assert.equal((await call("PUT", "/api/storage/maintenance", { body: { key: "logs", days: 3 }, headers: { "x-profile": "sam" } })).status, 200);
  const invalid = await call("PUT", "/api/storage/maintenance", { body: { key: "logs", days: "invalid" }, headers: { "x-profile": "sam" } });
  assert.equal(invalid.status, 400);
  assert.deepEqual(invalid.data, { error: "Invalid duration." });
  assert.deepEqual(updates.map((item) => [item.key, item.profileId]), [["logs", "sam"]]);
  assert.deepEqual((await call("POST", "/api/storage/maintenance/preview")).data, { plan: { profileId: "alex", admin: true, samples: true } });
  const run = await call("POST", "/api/storage/maintenance/run", { body: { keys: ["logs", "unknown"] } });
  assert.deepEqual(run.data.run.categories, [{ key: "logs", done: true }]);
  assert.deepEqual(audit.map((entry) => [entry.action, entry.details.categories]), [["storage.cleanup", ["logs"]]]);
  await call("POST", "/api/storage/maintenance/run", { body: { keys: ["logs"] }, headers: { "x-profile": "sam" } });
  assert.equal(audit.length, 1, "a member's cleanup is not in the admin audit");
  const safe = await call("POST", "/api/storage/maintenance/run", { body: { safeOnly: true, keys: ["uploads"] } });
  assert.deepEqual(safe.data.run.categories, [{ key: "sharedTrash", done: true }]);

});

test("server settings return 400 for invalid values without matching translated text", async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-test-server-config-"));
  onTeardown(t, () => removeTempDir(dataDir));
  const call = await serve(t, (app) => registerServerConfigRoutes(app, {
    isAdmin: () => true, dataDir, running: { port: 4242, httpsPort: 4243, host: "localhost" }, env: {},
  }));
  const invalid = await call("PUT", "/api/server-config", { body: { publicUrl: "file:///tmp" } });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.data.error, "publicUrl: the public URL must start with https:// or http://.");
  const invalidHost = await call("PUT", "/api/server-config", { body: { allowedHosts: "not a host!" } });
  assert.equal(invalidHost.status, 400);
  assert.match(invalidHost.data.error, /^Invalid hostname:/);
});

test("power: everyone reads the state, only admins change it, refusals of the service are 400", async (t) => {
  const powerService = {
    getStatus: async () => ({ sleeping: false }), enterSleep: async ({ force }) => { if (!force) throw new Error("Agents actifs."); return { sleeping: true }; },
    wakeUp: async () => ({ sleeping: false }), updateSchedule: async (body) => body,
  };
  const adminOnly = (request, response, next) => (request.profile.id === "alex" ? next() : response.status(403).json({ error: "Only administrators can run this command." }));
  const call = await serve(t, (app) => app.use(powerRoutes({ powerService, adminOnly })));
  assert.deepEqual((await call("GET", "/api/system/power", { headers: { "x-profile": "sam" } })).data, { sleeping: false });
  assert.equal((await call("POST", "/api/system/power/sleep", { body: { force: true }, headers: { "x-profile": "sam" } })).status, 403);
  assert.deepEqual(await call("POST", "/api/system/power/sleep", { body: {} }).then((r) => [r.status, r.data]), [400, { error: "Agents actifs." }]);
  assert.deepEqual((await call("POST", "/api/system/power/sleep", { body: { force: true } })).data, { sleeping: true });
  assert.deepEqual((await call("POST", "/api/system/power/wake")).data, { sleeping: false });
  assert.deepEqual((await call("PATCH", "/api/system/power/schedule", { body: { at: "23:00" } })).data, { schedule: { at: "23:00" } });
});

test("voice: one account holds the microphone while it listens, others see it busy and are refused", async (t) => {
  let listening = false;
  const broadcast = [];
  const voiceService = {
    installedLanguages: async () => ["fr"], state: () => ({ enabled: listening, listening }),
    start: async () => { listening = true; return { enabled: true, listening: true }; }, stop: () => { listening = false; return { enabled: false, listening: false }; },
    startDictation: async (sessionId, { language }) => ({ dictation: sessionId, language }), stopDictation: () => ({ dictation: null }),
    handle: async (text) => ({ heard: text }), say: async (text) => text,
  };
  voiceService.finish = async () => voiceService.stop();
  const broadcastVoice = (payload) => broadcast.push(payload);
  const voiceHolder = createVoiceHolder({ state: voiceService.state, stop: voiceService.stop, broadcast: broadcastVoice });
  const engines = { installed: true, languages: ["fr"] };
  const call = await serve(t, (app) => app.use(voiceRoutes({
    voiceService, voiceHolder, broadcastVoice,
    voiceClients: new Map(), assertSessionWritable: (profileId, id) => { if (id !== "s1") throw Object.assign(new Error("no"), { statusCode: 403 }); },
  })));
  assert.deepEqual((await call("POST", "/api/voice/start")).data, { enabled: true, listening: true, ...engines });
  assert.deepEqual((await call("GET", "/api/voice", { headers: { "x-profile": "sam" } })).data, { enabled: false, listening: false, busy: true, ...engines });
  assert.equal((await call("POST", "/api/voice/say", { body: { text: "hi" }, headers: { "x-profile": "sam" } })).status, 409);
  assert.deepEqual((await call("POST", "/api/voice/say", { body: { text: "hi" } })).data, { spoken: "hi" });
  assert.equal((await call("POST", "/api/voice/dictation", { body: { sessionId: "other" } })).status, 403);
  const dictation = await call("POST", "/api/voice/dictation", { body: { sessionId: "s1", language: "fr" } });
  assert.deepEqual(dictation.data, { dictation: "s1", language: "fr", ...engines });
  assert.deepEqual(broadcast, [{ type: "state", state: { dictation: "s1", language: "fr" } }]);
});

test("voice: only the account that spoke answers its confirmation, and only by naming it", async (t) => {
  const answered = [];
  const voiceService = {
    installedLanguages: async () => ["fr"], state: () => ({ enabled: false, listening: false }), stop: () => ({}), handle: async (text) => ({ heard: text }),
    answerPending: async (answer, _heard, id) => { answered.push([answer.answer, id]); return { id }; }, markUtterance: async (id) => id === "u1",
  };
  const voiceHolder = createVoiceHolder({ state: voiceService.state, stop: voiceService.stop, broadcast: () => {} });
  const call = await serve(t, (app) => app.use(voiceRoutes({ voiceService, voiceHolder, broadcastVoice: () => {}, voiceClients: new Map(), assertSessionWritable: () => {} })));
  await call("POST", "/api/voice/simulate", { body: { text: "new agent" } });
  const sam = { "x-profile": "sam" };
  assert.equal((await call("POST", "/api/voice/pending", { body: { id: "p1", answer: "confirm", values: { projectId: "other" } }, headers: sam })).status, 403);
  assert.equal((await call("POST", "/api/voice/utterances/u1/mark", { headers: sam })).status, 403);
  assert.equal((await call("POST", "/api/voice/pending", { body: { answer: "confirm" } })).status, 400);
  assert.deepEqual(answered, []);
  assert.deepEqual((await call("POST", "/api/voice/pending", { body: { id: "p1", answer: "confirm" } })).data, { answered: true });
  assert.deepEqual(answered, [["confirm", "p1"]]);
  assert.deepEqual((await call("POST", "/api/voice/utterances/u1/mark")).data, { marked: true });
});

test("map: only visible projects, writes need write access, messages only reach a running visible agent", async (t) => {
  const submitted = [];
  let invalidated = 0;
  const agentMap = {
    snapshot: async (context) => ({ window: context.window, nodes: [{ id: "n1" }], chats: new Map([["n1", ["hello"]]]), project: context.projectId }),
    exchanges: async ({ projectId, window, agentId }) => [{ projectId, window, agentId }],
    nodeDetails: async (node, window) => ({ details: node.id, window }), scanStatus: (projectId) => ({ projectId, running: false }),
    startScan: () => {}, applyScan: async (projectId) => ({ applied: projectId }), setOverride: async (projectId, node, fields) => ({ node, fields }),
    invalidate: () => { invalidated += 1; },
  };
  const tmux = { list: async () => [{ id: "a1" }], submit: async (id, text, options) => { submitted.push([id, text, options.byPerson]); } };
  const call = await serve(t, (app) => app.use(mapRoutes({
    agentMap, tmux, reviveAgent: async (id) => (id === "archived" ? "a1" : null), scopedProjects: (profileId) => (profileId === "alex" ? { p1: {} } : {}),
    projectWritable: (profileId, id) => profileId === "alex" && id === "p1", sessionVisible: (profileId, id) => profileId === "alex" && id !== "hidden",
    sessionWritable: (profileId, id) => id !== "readonly",
  })));
  assert.deepEqual((await call("GET", "/api/map?project=p1&window=7d")).data, { window: "7d", nodes: [{ id: "n1" }], project: "p1" });
  assert.equal((await call("GET", "/api/map?project=p1", { headers: { "x-profile": "sam" } })).status, 404);
  assert.equal((await call("GET", "/api/map/exchanges?project=nope")).status, 404);
  assert.deepEqual((await call("GET", "/api/map/exchanges?agent=a1")).data.exchanges, [{ projectId: null, window: "24h", agentId: "a1" }]);
  const node = await call("GET", "/api/map/node?project=p1&node=n1");
  assert.deepEqual([node.data.chat, node.data.details], [["hello"], "n1"]);
  assert.equal((await call("GET", "/api/map/node?project=p1&node=zz")).status, 404);
  assert.deepEqual((await call("POST", "/api/map/scan", { body: { project: "p1" } })).data, { projectId: "p1", running: false });
  assert.deepEqual((await call("POST", "/api/map/scan/apply", { body: { project: "p1" } })).data, { applied: "p1" });
  assert.equal((await call("POST", "/api/map/override", { body: { project: "p1" } })).status, 400);
  assert.deepEqual((await call("POST", "/api/map/override", { body: { project: "p1", node: "n1", fields: { x: 1 } } })).data, { override: { node: "n1", fields: { x: 1 } } });
  assert.equal((await call("POST", "/api/map/agents/a1/message", { body: {} })).status, 400);
  assert.equal((await call("POST", "/api/map/agents/hidden/message", { body: { message: "hi" } })).status, 404);
  assert.equal((await call("POST", "/api/map/agents/readonly/message", { body: { message: "hi" } })).status, 403);
  assert.equal((await call("POST", "/api/map/agents/stopped/message", { body: { message: "hi" } })).status, 409);
  assert.deepEqual((await call("POST", "/api/map/agents/a1/message", { body: { message: " hi " } })).data, { success: true, held: false });
  assert.deepEqual((await call("POST", "/api/map/agents/archived/message", { body: { message: "back" } })).data, { success: true, held: false });
  assert.deepEqual([submitted, invalidated], [[["a1", "hi", true], ["a1", "back", true]], 2]);
});

test("map message: refused at once over a covered composer, held only behind the person's own draft", async (t) => {
  let hasDraft = false;
  const forced = [];
  const tmux = {
    list: async () => [{ id: "a1" }],
    inputGate: { busy: () => hasDraft },
    // As TmuxController.submit over a menu: a forced send is refused, another one stays held.
    submit: (id, text, { force = false } = {}) => {
      forced.push(force);
      return force ? Promise.reject(Object.assign(new Error("Message not sent: a menu is open."), { statusCode: 409 })) : new Promise(() => {});
    },
  };
  const call = await serve(t, (app) => app.use(mapRoutes({
    agentMap: { invalidate: () => {} }, tmux, reviveAgent: async () => null, scopedProjects: () => ({}), projectWritable: () => true, sessionVisible: () => true, sessionWritable: () => true,
  })));
  const covered = await call("POST", "/api/map/agents/a1/message", { body: { message: "hi" } });
  assert.deepEqual([covered.status, covered.data.error], [409, "Message not sent: a menu is open."]);
  hasDraft = true;
  assert.deepEqual((await call("POST", "/api/map/agents/a1/message", { body: { message: "hi" } })).data, { success: true, held: true });
  assert.deepEqual(forced, [true, false]);
});

test("Claude accounts: only the primary profile manages them, a member sees only its sandboxed login", async (t) => {
  const removed = [];
  const migrations = new Map();
  const claudeAccounts = {
    list: () => [{ id: "c1", name: "Premier" }], loginCommand: (id) => `login ${id}`,
    add: async (name) => ({ id: "c2", name }), addRouter: async ({ name, url }) => ({ id: "r1", name, router: { url } }),
    rename: async (id, name) => ({ id, name }), updateRouter: async () => {}, remove: async (id) => { removed.push(id); },
  };
  const claudeAccountQuotas = { refreshIdentities: async () => [{ id: "c1", connected: true }] };
  const store = { all: () => ({ a1: { profileId: "sam", assistant: "claude", name: "Agent" }, a2: { profileId: "sam", assistant: "codex" }, a3: { profileId: "sam", assistant: "claude", claudeAccountId: "c1" } }) };
  const call = await serve(t, (app) => app.use(claudeAccountRoutes({
    store, tmux: { sandbox: { applies: (profileId) => profileId === "sam" } }, migrations,
    providerState: { remove: async (key) => { removed.push(key); } }, claudeAccounts, claudeAccountsStore: { get: () => ({ name: "Premier" }) },
    claudeAccountQuotas, primaryProfileId: "alex",
    personalClaude: (_profileId, item) => !item.claudeAccountId, personalClaudeConnected: async () => true,
  })));
  const mine = await call("GET", "/api/claude-accounts/mine", { headers: { "x-profile": "sam" } });
  assert.equal(mine.headers.get("cache-control"), "no-store");
  assert.deepEqual(mine.data, { sandboxed: true, connected: true, agents: [{ id: "a1", name: "Agent" }] });
  assert.deepEqual((await call("GET", "/api/claude-accounts/mine")).data, { sandboxed: false, connected: null, agents: [] });
  for (const [method, url] of [["GET", "/api/claude-accounts"], ["POST", "/api/claude-accounts"], ["PATCH", "/api/claude-accounts/c1"], ["DELETE", "/api/claude-accounts/c1"]]) {
    assert.equal((await call(method, url, { headers: { "x-profile": "sam" }, body: method === "GET" ? undefined : {} })).status, 403);
  }
  assert.deepEqual((await call("GET", "/api/claude-accounts")).data.accounts, [{ id: "c1", name: "Premier", connected: true, loginCommand: "login c1" }]);
  const added = await call("POST", "/api/claude-accounts", { body: { name: "Second" } });
  assert.deepEqual([added.status, added.data.account], [201, { id: "c2", name: "Second", connected: false, loginCommand: "login c2" }]);
  assert.deepEqual((await call("POST", "/api/claude-accounts", { body: { name: "Relais", router: { url: "http://r" } } })).data.account, { id: "r1", name: "Relais", router: { url: "http://r" }, connected: true, loginCommand: null });
  assert.deepEqual((await call("PATCH", "/api/claude-accounts/c1", { body: { name: "Renommé" } })).data.account, { id: "c1", name: "Renommé" });
  assert.deepEqual((await call("PATCH", "/api/claude-accounts/c1", { body: {} })).data.account, { id: "c1", name: "Premier" });
  migrations.set("s1", { claudeAccountId: "c1" });
  assert.equal((await call("DELETE", "/api/claude-accounts/c1")).status, 500);
  migrations.clear();
  assert.deepEqual((await call("DELETE", "/api/claude-accounts/c1")).data, { ok: true });
  assert.deepEqual(removed, ["c1", "claude-account:c1"]);
});

test("engines: admins only, unknown engines are 404, busy agents are left out of the relaunch", async (t) => {
  const relaunched = [];
  const call = await serve(t, (app) => app.use(engineRoutes({
    engineUpdates: { list: () => [{ engine: "claude" }], view: (engine) => (engine === "claude" ? {} : null), install: async (engine) => ({ installed: engine }) },
    isAdminRequest: (request) => request.profile.id === "alex",
    outdatedAgents: async () => [{ id: "a1" }, { id: "a2" }],
    relaunchBlocker: async (id) => (id === "a2" ? "busy" : null),
    relaunchAgent: async (id) => { relaunched.push(id); },
  })));
  for (const [method, url] of [["GET", "/api/engines"], ["POST", "/api/engines/claude/update"], ["POST", "/api/engines/claude/relaunch-idle"]]) {
    assert.equal((await call(method, url, { headers: { "x-profile": "sam" } })).status, 403);
  }
  assert.deepEqual((await call("GET", "/api/engines")).data, { engines: [{ engine: "claude", outdatedAgents: 2 }] });
  assert.equal((await call("POST", "/api/engines/zz/update")).status, 404);
  assert.equal((await call("POST", "/api/engines/zz/relaunch-idle")).status, 404);
  assert.deepEqual((await call("POST", "/api/engines/claude/update")).data, { installed: "claude" });
  assert.deepEqual((await call("POST", "/api/engines/claude/relaunch-idle")).data, { restarted: 1, busy: 1 });
  assert.deepEqual(relaunched, ["a1"]);
});

test("engine repair: offered to admins only, built-in and registry engines, 404 when Noyau cannot", async (t) => {
  const repaired = [];
  const call = await serve(t, (app) => app.use(engineRoutes({
    engineUpdates: { view: () => ({ label: "Codex" }), repairable: async (engine) => engine === "codex", repair: async (engine) => { repaired.push(engine); return { installed: "1.0.0" }; } },
    engineProviders: { view: (engine) => (engine === "grok" ? { label: "Grok", installable: true } : null), install: async (engine) => { repaired.push(engine); return { installed: true, version: "2.0.0" }; } },
    isAdminRequest: (request) => request.profile.id === "alex",
  })));
  assert.deepEqual((await call("GET", "/api/engines/codex/repair")).data, { repairable: true, label: "Codex" });
  assert.deepEqual((await call("GET", "/api/engines/codex/repair", { headers: { "x-profile": "sam" } })).data, { repairable: false, label: null });
  assert.equal((await call("POST", "/api/engines/codex/repair", { headers: { "x-profile": "sam" } })).status, 403);
  assert.equal((await call("POST", "/api/engines/zz/repair")).status, 404);
  assert.deepEqual((await call("POST", "/api/engines/codex/repair")).data, { ok: true, version: "1.0.0" });
  assert.deepEqual((await call("POST", "/api/engines/grok/repair")).data, { ok: true, version: "2.0.0" });
  assert.deepEqual(repaired, ["codex", "grok"]);
});

test("notifications: devices are the caller's own, the test borrows each visible agent in turn", async (t) => {
  const calls = [];
  let devices = 2;
  const push = {
    publicKey: () => "pk", subscribe: async (...args) => { calls.push(["subscribe", ...args]); }, unsubscribe: async (...args) => { calls.push(["unsubscribe", ...args]); },
    send: async (payload, profileId) => { calls.push(["send", payload.sessionId, profileId]); return devices; },
  };
  const tmux = { list: async () => [{ id: "a1", name: "Un", managed: true, projectId: "p1" }, { id: "a2", name: "Deux", managed: true }, { id: "hidden", managed: true }, { id: "raw", managed: false }] };
  const call = await serve(t, (app) => app.use(notificationRoutes({
    push, tmux, projects: { get: () => ({ name: "Projet" }) }, sessionVisible: (_profileId, id) => id !== "hidden", notificationIcon: async (id) => `/icon/${id}`,
  })));
  assert.deepEqual((await call("GET", "/api/notifications")).data, { publicKey: "pk" });
  assert.equal((await call("POST", "/api/notifications/subscribe", { body: { subscription: { endpoint: "e" }, deviceId: "x".repeat(80) } })).status, 201);
  assert.equal((await call("DELETE", "/api/notifications/subscribe", { body: { endpoint: "e" } })).status, 204);
  assert.deepEqual(calls.splice(0), [["subscribe", { endpoint: "e" }, "alex", "x".repeat(64)], ["unsubscribe", "e", "alex"]]);
  const first = await call("POST", "/api/notifications/test");
  assert.deepEqual(first.data, { ok: true, devices: 2, inApp: false, agent: "Un", icon: "/icon/a1" });
  assert.equal((await call("POST", "/api/notifications/test")).data.agent, "Deux");
  assert.equal((await call("POST", "/api/notifications/test")).data.agent, "Un");
  assert.deepEqual(calls.map((entry) => entry[1]), ["a1", "a2", "a1"]);
  devices = 0;
  const unavailable = await call("POST", "/api/notifications/test");
  assert.equal(unavailable.status, 400);
  assert.deepEqual(unavailable.data, { error: "No active push device. Re-enable alerts from the installed HTTPS app.", code: "no-active-push-device" });
});

test("notifications: the test also records an in-app toast for the borrowed agent", async (t) => {
  const recorded = [];
  const push = { publicKey: () => "pk", send: async () => 0 };
  const tmux = { list: async () => [{ id: "a1", name: "Un", managed: true }] };
  const call = await serve(t, (app) => app.use(notificationRoutes({
    push, tmux, projects: { get: () => null }, sessionVisible: () => true, notificationIcon: async () => null,
    recordNotification: async (profileId, entry) => { recorded.push([profileId, entry.kind, entry.title, entry.target]); return { id: "n1" }; },
  })));
  const result = await call("POST", "/api/notifications/test");
  assert.equal(result.status, 200);
  assert.deepEqual(result.data, { ok: true, devices: 0, inApp: true, agent: "Un", icon: null });
  assert.deepEqual(recorded, [["alex", "agent", "Un", { kind: "session", id: "a1", state: "waiting" }]]);
});

test("subscriptions: only the owner changes an item, plans are checked, the auto-switch mode is validated", async (t) => {
  const changes = [];
  let mode = "off", order = {};
  const items = { alex: [{ key: "claude:c1", engine: "claude", accountId: "c1", planDetected: false }, { key: "codex", engine: "codex", accountId: null, planDetected: true }], sam: [] };
  const subscriptions = {
    mode: () => mode, setMode: async (_profileId, next) => { if (!["off", "on"].includes(next)) throw new Error("Mode inconnu."); mode = next; },
    setEnabled: async (key, enabled) => { changes.push(["enabled", key, enabled]); }, setManualPlan: async (key, plan) => { changes.push(["plan", key, plan]); },
    priority: (profileId) => order[profileId] || null, setPriority: async (profileId, keys) => { order = { ...order, [profileId]: keys }; },
  };
  const call = await serve(t, (app) => app.use(subscriptionRoutes({
    subscriptions, subscriptionItems: (profileId) => items[profileId] || [], primaryProfileId: "alex",
    claudeAccounts: { list: () => [{ id: "c1" }] }, engineAccounts: { get: () => null, update: async () => {} },
  })));
  const listed = await call("GET", "/api/subscriptions");
  assert.equal(listed.headers.get("cache-control"), "no-store");
  assert.deepEqual([listed.data.autoSwitch, listed.data.accountsAvailable, listed.data.items.length], ["off", true, 2]);
  assert.equal((await call("GET", "/api/subscriptions", { headers: { "x-profile": "sam" } })).data.accountsAvailable, false);
  assert.equal((await call("PUT", "/api/subscriptions/nope", { body: { enabled: true } })).status, 404);
  assert.equal((await call("PUT", "/api/subscriptions/nope", { headers: { "x-profile": "sam" }, body: { enabled: true } })).status, 403);
  assert.equal((await call("PUT", "/api/subscriptions/claude:c1", { body: {} })).status, 400);
  assert.equal((await call("PUT", "/api/subscriptions/claude:c1", { body: { enabled: "yes" } })).status, 400);
  assert.equal((await call("PUT", "/api/subscriptions/claude:c1", { body: { plan: "no-such-plan" } })).status, 400);
  assert.equal((await call("PUT", "/api/subscriptions/codex", { body: { plan: "pro" } })).status, 400);
  assert.deepEqual((await call("PUT", "/api/subscriptions/claude:c1", { body: { enabled: false } })).data.ok, true);
  assert.deepEqual(changes, [["enabled", "claude:c1", false]]);
  assert.deepEqual((await call("PUT", "/api/auto-switch", { body: { mode: "on" } })).data, { ok: true, autoSwitch: "on" });
  assert.equal((await call("PUT", "/api/auto-switch", { body: { mode: "zz" } })).status, 400);
  // Priority: the profile's own subscriptions only, null goes back to the built-in order.
  assert.equal((await call("PUT", "/api/subscriptions/order", { body: { keys: ["codex", "claude:c1"] } })).data.customOrder, true);
  assert.deepEqual(order.alex, ["codex", "claude:c1"]);
  assert.equal((await call("PUT", "/api/subscriptions/order", { body: { keys: ["claude:other"] } })).status, 400);
  assert.equal((await call("PUT", "/api/subscriptions/order", { body: { keys: "codex" } })).status, 400);
  assert.equal((await call("PUT", "/api/subscriptions/order", { headers: { "x-profile": "sam" }, body: { keys: ["claude:c1"] } })).status, 400);
  assert.equal((await call("GET", "/api/subscriptions")).data.customOrder, true);
  assert.equal((await call("PUT", "/api/subscriptions/order", { body: { keys: null } })).data.customOrder, false);
});

test("profiles: members see others without their settings, only admins create or remove, passwords need the current one", async (t) => {
  const { hash, salt } = hashPassword("old-secret-9");
  const store = {
    alex: { id: "alex", name: "Alex", role: "admin", primary: true, todoFile: "/data/alex/todo.md", theme: "dark" },
    sam: { id: "sam", name: "Sam", role: "user", todoFile: "/data/sam/todo.md", passwordHash: hash, passwordSalt: salt, theme: "light" },
  };
  const events = [];
  const profileService = {
    list: () => Object.values(store), get: (id) => store[id], getPublic: (id) => store[id],
    profileTodoFile: (id) => `/data/${id}/todo.md`,
    create: async (body) => (store[body.id] = { id: body.id, name: body.name, role: "user" }),
    update: async (id, body) => Object.assign(store[id], { name: body.name ?? store[id].name }),
    setPassword: async (id) => { events.push(["password", id]); return store[id]; },
    setAvatarVersion: async (id, version) => ({ ...store[id], avatarVersion: version, avatarUrl: version && `/a/${id}` }),
  };
  const call = await serve(t, (app) => app.use(profileRoutes({
    profileService, primaryProfileId: "alex",
    profileAvatars: { save: async () => {}, remove: async (id) => events.push(["avatar-remove", id]) },
    isAdminRequest: (request) => store[request.profile.id]?.role === "admin",
    ensureProfileRuntime: async (id) => events.push(["runtime", id]),
    adminAudit: { record: async (entry) => events.push(["audit", entry.action, entry.targetId]) },
    signOutEverywhere: async (id) => events.push(["signout", id]),
    resetProfileTodo: () => {},
    removeProfileEverywhere: async (id, { action }) => { delete store[id]; events.push(["removed", id, action]); },
    sendAvatar: async (_request, response) => response.status(204).end(),
    youngGuard: { beforePassword: async (request) => events.push(["young-device-check", request.profile.id]) },
  })));
  const seen = (await call("GET", "/api/profiles", { headers: { "x-profile": "sam" } })).data;
  assert.deepEqual([seen.isAdmin, seen.activeProfileId, seen.primaryProfileId], [false, "sam", "alex"]);
  assert.equal(seen.profiles.find((profile) => profile.id === "alex").todoFile, undefined);
  assert.equal(seen.profiles.find((profile) => profile.id === "sam").todoFile, "/data/sam/todo.md");
  assert.equal((await call("POST", "/api/profiles", { headers: { "x-profile": "sam" }, body: { id: "kim" } })).status, 403);
  assert.equal((await call("POST", "/api/profiles", { body: { id: "kim", name: "Kim" } })).status, 201);
  assert.equal((await call("PATCH", "/api/profiles/kim", { headers: { "x-profile": "sam" }, body: { name: "K" } })).status, 500);
  assert.equal((await call("PATCH", "/api/profiles/sam", { headers: { "x-profile": "sam" }, body: { todoFile: "/etc/passwd" } })).status, 403);
  assert.equal((await call("PATCH", "/api/profiles/sam", { headers: { "x-profile": "sam" }, body: { name: "Samuel" } })).data.profile.name, "Samuel");
  assert.equal((await call("GET", "/api/profiles/nobody/avatar")).status, 404);
  assert.equal((await call("GET", "/api/profiles/alex/avatar", { headers: { "x-profile": "sam" } })).status, 204);
  assert.equal((await call("DELETE", "/api/profiles/alex/avatar", { headers: { "x-profile": "sam" } })).status, 403);
  assert.equal((await call("DELETE", "/api/profiles/sam/avatar")).data.avatarUrl, null);
  assert.equal((await call("POST", "/api/profiles/sam/password", { body: { password: "x" } })).data.code, "use-reset-link");
  assert.equal((await call("POST", "/api/profiles/sam/password", { headers: { "x-profile": "sam" }, body: { password: "new-secret-9" } })).data.code, "current-password-required");
  assert.equal((await call("POST", "/api/profiles/sam/password", { headers: { "x-profile": "sam", "x-agent": "a1" }, body: { password: "new-secret-9", currentPassword: "old-secret-9" } })).status, 403);
  assert.equal((await call("POST", "/api/profiles/sam/password", { headers: { "x-profile": "sam" }, body: { password: "new-secret-9", currentPassword: "old-secret-9" } })).status, 200);
  assert.equal((await call("DELETE", "/api/profiles/kim", { headers: { "x-profile": "sam" } })).status, 403);
  assert.deepEqual((await call("DELETE", "/api/profiles/kim")).data, { ok: true });
  assert.deepEqual(events, [
    ["runtime", "kim"], ["audit", "user.create", "kim"], ["avatar-remove", "sam"], ["audit", "user.avatar-remove", "sam"],
    ["young-device-check", "sam"], ["password", "sam"], ["signout", "sam"], ["removed", "kim", "user.remove"],
  ]);
});

test("shares: owners list what they can share, only the owner revokes a person, a recipient leaves on its own", async (t) => {
  const project = { name: "Site", sharing: { mode: "users", users: [{ id: "sam", access: "read" }] } };
  const projectStore = new Map([["site", project]]);
  let shares = [{ kind: "project", key: "site", label: "Site", ownerId: "alex", projectId: "site", mode: "users", users: [{ id: "sam", access: "read" }] }];
  const revoked = [];
  const call = await serve(t, (app) => app.use(shareRoutes({
    profileService: { isActive: () => true, get: (id) => ({ name: id.toUpperCase() }) },
    projects: { get: (id) => projectStore.get(id), set: async (id, value) => { projectStore.set(id, value); shares = []; } },
    ownedProjects: (owner) => (owner === "alex" ? [...projectStore] : []),
    projectFilesService: { readFolders: async () => ({ folders: ["docs"] }) },
    folderSharing: { get: () => null, set: async () => {}, remove: async () => {} },
    todosView: async () => ({ folders: [{ id: "root" }, { id: "f1", name: "Courses", sharing: null }] }),
    notes: { notes: { all: () => ({}) }, notebooks: { all: () => ({}) } },
    adminAllShares: async () => shares,
    adminRevokeShare: async (share) => revoked.push(share),
  })));
  const shareable = (await call("GET", "/api/shareable")).data.items.map((item) => item.key);
  assert.deepEqual(shareable, ["site", "files:site/docs", "todo:alex/f1"]);
  assert.equal((await call("GET", "/api/shares")).data.byMe.length, 1);
  assert.equal((await call("DELETE", "/api/shares", { headers: { "x-profile": "sam" }, body: { kind: "project", key: "site", userId: "sam" } })).status, 404);
  assert.equal((await call("DELETE", "/api/shares", { body: { kind: "project", key: "site", userId: "nobody" } })).status, 404);
  assert.equal((await call("DELETE", "/api/shares", { body: { kind: "project", key: "site", userId: "sam" } })).status, 200);
  assert.deepEqual(revoked, [{ kind: "project", key: "site", userId: "sam" }]);
  assert.equal((await call("POST", "/api/shares/leave", { body: { kind: "project", key: "site" } })).status, 404);
  assert.equal((await call("POST", "/api/shares/leave", { headers: { "x-profile": "sam" }, body: { kind: "project", key: "site" } })).status, 200);
  assert.equal(projectStore.get("site").sharing.users?.some((user) => user.id === "sam") ?? false, false);
});

test("uploads: only into a writable running agent, kept in the agent owner's folder, previews follow agent visibility", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-uploads-"));
  onTeardown(t, () => removeTempDir(dir));
  const sessions = { "sam-agent": { profileId: "sam" }, "kim-agent": { profileId: "kim" } };
  const call = await serve(t, (app) => app.use(uploadRoutes({
    fileUpload: multer({ limits: { fileSize: 1024, files: 1 } }), store: { get: (id) => sessions[id] }, tmux: { exists: async (id) => Boolean(sessions[id]) },
    primaryProfileId: "alex", profileUploadDir: (id) => path.join(dir, id),
    sessionVisible: (profileId, id) => id === "sam-agent" || profileId === "kim", sessionWritable: (_profileId, id) => id === "sam-agent",
    sendStoredFile: async (_request, response, filePath) => response.json({ filePath }),
  })));
  assert.equal((await call("POST", "/api/uploads/raw-files", { body: { sessionId: "kim-agent", files: [{ name: "a.txt", content: "x" }] } })).status, 500);
  assert.equal((await call("POST", "/api/uploads/raw-files", { body: { sessionId: "sam-agent", files: [] } })).status, 500);
  const raw = await call("POST", "/api/uploads/raw-files", { body: { sessionId: "sam-agent", files: [{ name: "../notes.md", content: "héllo" }] } });
  assert.equal(raw.status, 201);
  const [created] = raw.data.files;
  assert.deepEqual([path.dirname(created.path), created.name, created.size], [path.join(dir, "sam"), ".._notes.md", 6]);
  assert.equal(await fs.readFile(created.path, "utf8"), "héllo");
  const form = new FormData();
  form.append("sessionId", "sam-agent");
  form.append("file", new Blob(["data"]), "report.weird~ext");
  const uploaded = await call("POST", "/api/uploads/file", { body: form });
  assert.equal(uploaded.status, 201);
  assert.deepEqual([path.dirname(uploaded.data.path), path.extname(uploaded.data.path), uploaded.data.name, uploaded.data.image], [path.join(dir, "sam"), ".bin", "report.weird~ext", false]);
  const filename = path.basename(uploaded.data.path);
  assert.equal((await call("GET", `/api/uploads/files/${filename}`)).data.filePath, uploaded.data.path);
  assert.equal((await call("GET", `/api/uploads/files/${path.basename(created.path)}`)).status, 404);
  assert.equal((await call("GET", "/api/uploads/files/..secret")).status, 404);
  assert.equal((await call("GET", "/api/uploads/files/kim-agent-x.txt")).status, 404);
});

test("inbox: only visible non-shell agents, waiting agents first, search needs real words", async (t) => {
  const sessions = [
    { id: "a1", assistant: "claude", name: "Build", profileId: "alex", projectId: "site" },
    { id: "a2", assistant: "codex", name: "Hidden", profileId: "kim" },
    { id: "sh", assistant: "shell", name: "Shell", profileId: "alex" },
  ];
  const call = await serve(t, (app) => app.use(inboxRoutes({
    tmux: { list: async () => sessions, capture: async () => "" }, store: { get: () => ({}) }, handover: {}, agentMap: {},
    promptWatcher: { isWaiting: (id) => id === "a1" }, heavyReads: { get: (_key, read) => read() },
    sessionVisible: (_profileId, id) => id !== "a2", notQuestionsFor: () => ({ ignored: () => null }),
  })));
  const inbox = await call("GET", "/api/inbox");
  assert.equal(inbox.headers.get("cache-control"), "no-store");
  assert.deepEqual(inbox.data.items.map((item) => [item.sessionId, item.kind, item.canEdit]), [["a1", "prompt", true]]);
  assert.equal((await call("GET", "/api/inbox", { headers: { "x-profile": "sam" } })).data.items[0].canEdit, false);
  assert.deepEqual((await call("GET", "/api/search/conversations?q=a")).data, { hits: [] });
});

test("the certificate of the easy address is for home: 404 to a stranger from the Internet, on or off", async (t) => {
  let authority = "test certificate";
  const call = await serve(t, (app) => app.use(publicAssetRoutes({ isStranger: (request) => request.headers["x-stranger"] === "1", easyAuthority: async () => authority })));
  const statuses = async () => [(await call("GET", "/noyau-easy.cer")).status, (await call("GET", "/noyau-easy.cer", { headers: { "x-stranger": "1" } })).status];
  assert.deepEqual(await statuses(), [200, 404]);
  authority = null;
  assert.deepEqual(await statuses(), [404, 404]);
});
