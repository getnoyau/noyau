// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { AdminAudit } from "./admin-audit.js";
import { adminRoutes } from "./admin-routes.js";
import { Invitations } from "./invitations.js";
import { LoginSessions } from "./login-sessions.js";
import { ProfileActivity } from "./profile-activity.js";
import { ProfileService } from "./profile-service.js";
import { SessionStore } from "./session-store.js";

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), "noyau-admin-"));
const memoryStore = () => {
  const data = {};
  return { get: (id) => data[id] || null, all: () => data, set: async (id, value) => { data[id] = value; }, remove: async (id) => { delete data[id]; } };
};

test("an invitation is single-use, expires, and replaces the previous one", async () => {
  let clock = 0;
  const invitations = new Invitations({ store: memoryStore(), now: () => clock });
  const first = await invitations.create("sam", { ttlMs: 1000 });
  const second = await invitations.create("sam", { ttlMs: 1000 });
  assert.equal(invitations.peek(first.code), null, "a new invitation cancels the old one");
  assert.equal(invitations.peek(second.code).profileId, "sam");
  assert.ok(invitations.pending("sam"));
  assert.equal((await invitations.consume(second.code)).profileId, "sam");
  assert.equal(await invitations.consume(second.code), null);
  const third = await invitations.create("kim", { ttlMs: 1000 });
  clock = 1000;
  assert.equal(invitations.peek(third.code), null);
  assert.equal(invitations.peek("short"), null);
});

async function adminServer() {
  const dir = await tmp();
  const store = new SessionStore(path.join(dir, "profiles.json"));
  store.data = { alex: { name: "Alex", primary: true, role: "admin", todoFile: path.join(dir, "a.md") }, sam: { name: "Sam", role: "user", todoFile: path.join(dir, "s.md") } };
  const profiles = new ProfileService({ store, dataDir: dir, primaryTodoFile: path.join(dir, "a.md") });
  const audit = new AdminAudit({ file: path.join(dir, "audit.jsonl") });
  const invitations = new Invitations({ store: memoryStore() });
  const activity = new ProfileActivity({ store: memoryStore() });
  const revoked = [];
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.profile = { id: request.headers["x-as"] }; request.apiTokenId = request.headers["x-api-token"] || null; next(); });
  const sessions = new LoginSessions({ store: memoryStore() });
  const signedOut = [];
  let authSettings = { picker: false, signup: "closed" };
  const settings = { get: () => authSettings, set: async (input) => (authSettings = { ...authSettings, ...input }) };
  const signOut = async (id, { except = null } = {}) => (signedOut.push(id), sessions.revokeProfile(id, { except }));
  app.use("/api/admin", adminRoutes({ profiles, audit, invitations, activity, usage: async () => ({ projects: 0, agents: 0, disk: { total: 0 } }), shares: async () => [], revokeShare: async (share) => (revoked.push(share), share.userId === "sam"), sessions, signOut, settings }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 400).json({ error: error.message }));
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/admin`;
  const call = async (as, method, url, body, headers = {}) => {
    const response = await fetch(base + url, { method, headers: { "content-type": "application/json", "x-as": as, ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  return { server, call, audit, invitations, profiles, revoked, sessions, signedOut };
}

test("admin routes: only active admins, never through an API token", async (t) => {
  const { server, call } = await adminServer();
  t.after(() => server.close());
  assert.equal((await call("sam", "GET", "/users")).status, 403);
  assert.equal((await call("alex", "GET", "/users", null, { "x-api-token": "t1" })).status, 403);
  const list = await call("alex", "GET", "/users");
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.users.map((user) => [user.id, user.role, user.hasPassword]), [["alex", "admin", false], ["sam", "user", false]]);
  assert.equal(list.body.users[0].passwordHash, undefined);
});
