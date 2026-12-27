// SPDX-License-Identifier: AGPL-3.0-only
// "All my agents": one setting of the computer owner, and what it never covers.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { AgentCommunicationService } from "../agent-tools.js";
import { createProjectAccess } from "../project-access.js";
import { screenControlRoutes } from "../routes/screen-control.js";
import { ScreenControl } from "./manager.js";
import { createOutsideReach } from "./outside-reach.js";
import { screenPermission } from "./permission.js";

const ALL = { allAgents: true };
const allows = (entry, project, options = ALL) => screenPermission(entry, project, "owner", options);

test("the agent's own setting comes first, then the project, then All my agents", () => {
  assert.equal(allows({}, null, {}), null);
  assert.equal(allows({}, null), "all");
  assert.equal(allows({ screenControl: true }, { screenControl: true }), "agent");
  assert.equal(allows({}, { screenControl: true }), "project");
  assert.equal(allows({}, { screenControl: false }), "all");
});

test("All my agents never covers a stopped agent, a shell or another member's agent", () => {
  assert.equal(allows({ screenControl: false }, null), null);
  assert.equal(allows({ screenControl: false }, { screenControl: true }), null);
  assert.equal(allows({ assistant: "shell" }, null), null);
  assert.equal(allows({ profileId: "guest" }, null), null);
  assert.equal(allows(null, null), null);
});

test("All my agents leaves out an agent outside people can write to; its own and its project's permission still count", () => {
  const options = { allAgents: true, isOutside: () => true };
  assert.equal(allows({}, null, options), null);
  assert.equal(allows({ screenControl: true }, null, options), "agent");
  assert.equal(allows({}, { screenControl: true }, options), "project");
});

function reachSetup() {
  const sessions = {
    mine: { profileId: "owner" }, hooked: { profileId: "owner", agentId: "agent-hooked" }, ran: { profileId: "owner" }, commenter: { profileId: "owner" },
    round: { profileId: "owner", agentId: "agent-round" }, marked: { profileId: "owner", outsideInput: "webhook" },
    lent: { profileId: "owner", sharing: { mode: "users", users: [{ id: "guest", access: "write" }] } },
    watched: { profileId: "owner", sharing: { mode: "users", users: [{ id: "guest", access: "read" }] } },
    teamwork: { profileId: "owner", projectId: "open" },
  };
  const projects = { open: { profileId: "owner", sharing: { mode: "everyone", access: "write", users: [] } } };
  const all = (map) => ({ get: (id) => map[id], all: () => map });
  const access = createProjectAccess({ projects: all(projects), sessions: all(sessions), profiles: { isActive: () => true, list: () => [{ id: "owner" }, { id: "guest" }] }, primaryProfileId: () => "owner" });
  const automations = [
    { id: "a1", trigger: { type: "webhook" }, boundThread: { id: "agent-hooked" } },
    { id: "a2", trigger: { type: "webhook" }, runs: [{ thread: { id: "ran" } }] },
    { id: "a3", trigger: { type: "cron" }, boundThread: { id: "mine" }, runs: [{ thread: { id: "agent-round" } }] },
  ];
  const reach = createOutsideReach({
    primaryProfileId: "owner", profileIds: () => ["owner", "guest"], sessionWritable: access.sessionWritable, projectWritable: access.projectWritable, isStored: (id) => Boolean(sessions[id]),
    automations: () => automations,
    commentWork: () => ({ agentIds: ["commenter"], automationIds: [] }),
  });
  return { sessions, automations, reach, access };
}

test("who outside can write to an agent: a webhook, a member it is shared with, the public comments", () => {
  const { sessions, reach } = reachSetup();
  const of = (id) => reach(id, sessions[id]);
  assert.equal(of("mine"), null);
  assert.equal(of("hooked"), "webhook");
  assert.equal(of("ran"), "webhook");
  assert.equal(of("marked"), "webhook");
  assert.equal(of("commenter"), "comments");
  assert.equal(of("lent"), "shared");
  assert.equal(of("watched"), null);
  assert.equal(of("teamwork"), "shared");
  // An agent being created, whose record is saved only once it runs.
  assert.equal(reach("starting", { profileId: "owner", projectId: "open" }), "shared");
});

test("the threads of the comments playbook's round are left out too", () => {
  const { sessions } = reachSetup();
  const reach = createOutsideReach({
    primaryProfileId: "owner", profileIds: () => [], sessionWritable: () => false, projectWritable: () => false, isStored: () => true,
    automations: () => [{ id: "round-1", trigger: { type: "cron" }, runs: [{ thread: { id: "agent-round" } }] }],
    commentWork: () => ({ agentIds: [], automationIds: ["round-1"] }),
  });
  assert.equal(reach("round", sessions.round), "comments");
});

test("an agent created or forked by one outside people can reach is left out as well", async () => {
  const created = [];
  const tmux = { async create(options) { created.push(options); return { id: `noyau-claude-${created.length}`, name: options.name, assistant: options.assistant, cwd: options.cwd, yolo: false }; } };
  const sessions = { hooked: { profileId: "sam", assistant: "claude", cwd: process.cwd() }, calm: { profileId: "sam", assistant: "claude", cwd: process.cwd() } };
  const service = new AgentCommunicationService({ tmux, store: { get: (id) => sessions[id] || null, all: () => sessions } });
  service.outsideInputOf = (id) => (id === "hooked" ? "webhook" : null);
  const make = (extra) => service.create({ name: "Child", assistant: "claude", cwd: process.cwd(), profileId: "sam", ...extra });
  await make({ callerSessionId: "hooked" });
  assert.equal(created.at(-1).outsideInput, "webhook");
  await make({ callerSessionId: "calm" });
  assert.equal(created.at(-1).outsideInput, undefined);
  await make({ outsideInput: "comments" });
  assert.equal(created.at(-1).outsideInput, "comments");
});

async function serve(t) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "screen-all-"));
  const entries = { own: { name: "Own", screenControl: true }, covered: { name: "Covered" }, project: { name: "Project", projectId: "shop" }, stopped: { name: "Stopped", screenControl: false } };
  const projects = { shop: { name: "Shop", screenControl: true } };
  const setting = { master: true, allAgents: false };
  const closed = [];
  const permissionOf = (id) => screenPermission(entries[id], projects[entries[id]?.projectId], "owner", { allAgents: setting.allAgents });
  const manager = new ScreenControl({
    dataDir, presenceCheckMs: 0, getMode: () => "autonomous", isMasterOn: () => setting.master, canRequest: (id) => entries[id]?.screenControl !== false, isEnabled: (id) => Boolean(permissionOf(id)),
    pick: () => ({ reason: null, driver: { open: async () => {}, size: async () => ({ widthPx: 100, heightPx: 100 }), isLocked: async () => false, pointer: async () => ({ x: 1, y: 1 }), releaseAll: async () => {}, close: () => closed.push(true), isPasswordFocused: async () => false, windows: async () => [], press: async () => {} } }),
  });
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => {
    request.agentSessionId = request.headers["x-agent"] || undefined;
    request.apiTokenId = request.headers["x-token"] || undefined;
    request.profile = { id: request.headers["x-profile"] || "owner" };
    next();
  });
  app.use(screenControlRoutes({
    screenControl: manager, store: { get: (id) => entries[id] || null }, projects: { get: (id) => projects[id] }, primaryProfileId: "owner", sessionVisible: () => true, permissionOf,
    setEnabled: async (id, isEnabled) => { entries[id].screenControl = isEnabled; }, setProjectEnabled: async () => {},
    isAllAgents: () => setting.allAgents, setAllAgents: async (isEnabled) => { setting.allAgents = isEnabled; }, setMaster: async (isEnabled) => { setting.master = isEnabled; },
  }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = http.createServer(app);
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  t.after(async () => {
    await manager.closeAll();
    server.closeAllConnections();
    await new Promise((resolve) => { server.close(resolve); });
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  const call = async (method, url, { headers = {}, body } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  const put = (enabled, headers) => call("PUT", "/api/screen-control/all-agents", { headers, body: { enabled } });
  const press = (id) => call("POST", `/api/sessions/${id}/screen/action`, { headers: { "x-agent": id }, body: { type: "press", key: "Enter" } });
  return { call, put, press, manager, setting, closed, entries };
}

test("only the computer owner, signed in, changes All my agents: never an agent, a token or a member", async (t) => {
  const { put, setting, call } = await serve(t);
  for (const headers of [{ "x-agent": "covered" }, { "x-token": "full-token" }, { "x-profile": "guest" }]) assert.equal((await put(true, headers)).status, 403);
  assert.equal(setting.allAgents, false);
  assert.equal((await put(true)).body.allAgents, true);
  assert.equal((await call("GET", "/api/screen-control")).body.computer.allAgents, true);
});

test("turning All my agents on covers the agent and says so; off takes it back at once and closes its screen", async (t) => {
  const { put, press, call, manager, closed, entries } = await serve(t);
  assert.equal((await press("covered")).status, 403);
  await put(true);
  assert.equal((await call("GET", "/api/sessions/covered/screen")).body.source, "all");
  assert.equal((await press("covered")).status, 200);
  assert.equal((await press("stopped")).status, 403);
  await put(false);
  assert.equal(manager.get("covered"), null);
  assert.equal(closed.length, 1);
  assert.equal((await press("covered")).status, 403);
  // Allowed one by one or by project: untouched.
  assert.equal((await press("own")).status, 200);
  await put(false);
  assert.ok(manager.get("own"));
  assert.equal(entries.covered.screenControl, undefined);
});
