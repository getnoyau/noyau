// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import multer from "multer";
import { storageRoutes } from "./storage.js";
import { voiceRoutes } from "./voice.js";
import { createVoiceHolder } from "../voice-holder.js";
import { mapRoutes } from "./map.js";
import { claudeAccountRoutes } from "./claude-accounts.js";
import { engineRoutes } from "./engines.js";
import { profileRoutes } from "./profiles.js";
import { shareRoutes } from "./shares.js";
import { uploadRoutes } from "./uploads.js";
import { hashPassword } from "../security.js";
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
