// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { AdminAudit } from "./admin-audit.js";
import { adminRoutes } from "./admin-routes.js";
import { listShares, listNoteShares, withoutUser } from "./admin-shares.js";
import { pathSize } from "./disk-usage.js";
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

test("the audit log appends and reads newest first, filtered by person", async () => {
  const dir = await tmp();
  let clock = 1_000;
  const audit = new AdminAudit({ file: path.join(dir, "audit.jsonl"), now: () => clock++ });
  await audit.record({ actorId: "alex", action: "user.create", targetId: "sam" });
  await audit.record({ actorId: "alex", action: "user.role", targetId: "kim", details: { from: "user", to: "admin" } });
  const all = await audit.list();
  assert.deepEqual(all.map((entry) => entry.action), ["user.role", "user.create"]);
  assert.deepEqual((await audit.list({ targetId: "sam" })).map((entry) => entry.targetId), ["sam"]);
  assert.equal((await audit.list({ limit: 1 })).length, 1);
});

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

test("activity is live in memory and persisted at most once a minute, logins always", async () => {
  let clock = 0;
  const store = memoryStore();
  const activity = new ProfileActivity({ store, now: () => clock });
  activity.touch("sam");
  clock = 10_000;
  activity.touch("sam");
  assert.equal(activity.get("sam").lastSeenAt, 10_000);
  assert.equal(store.get("sam").lastSeenAt, 0);
  activity.touch("sam", "login");
  assert.equal(store.get("sam").logins, 1);
  assert.equal(activity.get("kim").lastSeenAt, null);
});

test("share overview lists people per project and folder; withoutUser removes one person or everyone", () => {
  const shares = listShares({
    projects: [["project-atlas", { name: "Atlas", profileId: "alex", sharing: { mode: "users", users: [{ id: "sam", access: "write" }] } }], ["project-orbit", { name: "Orbit", profileId: "alex", sharing: { mode: "private", users: [] } }]],
    folders: [["todo:alex/f1", { mode: "users", users: [{ id: "kim", access: "read" }] }], ["files:project-atlas/Plans", { mode: "everyone", access: "read" }], ["files:gone/X", { mode: "everyone" }]],
    ownerOf: (project) => project.profileId,
    projectName: (id) => ({ "project-atlas": "Atlas" })[id],
    todoFolderName: () => "Maison",
  });
  assert.deepEqual(shares.map((share) => [share.kind, share.label, share.users.map((user) => user.id).join()]), [["files-folder", "Atlas / Plans", "*"], ["project", "Atlas", "sam"], ["todo-folder", "Maison", "kim"]]);
  assert.deepEqual(withoutUser({ mode: "users", users: [{ id: "sam", access: "write" }, { id: "kim", access: "read" }] }, "sam"), { mode: "users", users: [{ id: "kim", access: "read" }] });
  assert.deepEqual(withoutUser({ mode: "users", users: [{ id: "sam", access: "write" }] }, "sam"), { mode: "private", users: [] });
  assert.equal(withoutUser({ mode: "users", users: [{ id: "sam", access: "write" }] }, "kim"), null);
  assert.deepEqual(withoutUser({ mode: "everyone", access: "read" }, "*"), { mode: "private", users: [] });
});

test("note overview lists directly shared notes and notebooks, with who left, and skips trashed notes", () => {
  const shares = listNoteShares({
    notebooks: [{ id: "nb-1", name: "Recettes", ownerId: "alex", sharing: { mode: "everyone", access: "read", excluded: ["sam"] } }, { id: "nb-2", name: "Perso", ownerId: "alex", sharing: { mode: "private", users: [] } }],
    notes: [{ id: "note-1", title: "Voyage", ownerId: "sam", sharing: { mode: "users", users: [{ id: "kim", access: "write" }] } }, { id: "note-2", title: "Jetée", ownerId: "sam", trashedAt: 1, sharing: { mode: "everyone" } }],
  });
  assert.deepEqual(shares.map((share) => [share.kind, share.label, share.ownerId, share.users.map((user) => user.id).join(), share.excluded || null]), [["note", "Voyage", "sam", "kim", null], ["notebook", "Recettes", "alex", "*", ["sam"]]]);
});

test("pathSize sums files recursively and ignores symlinks", async () => {
  const dir = await tmp();
  await fs.mkdir(path.join(dir, "a"));
  await fs.writeFile(path.join(dir, "a", "x"), "12345");
  await fs.writeFile(path.join(dir, "y"), "123");
  await fs.symlink("/etc/hostname", path.join(dir, "link"));
  assert.equal(await pathSize(dir), 8);
  assert.equal(await pathSize(path.join(dir, "missing")), 0);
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

test("admin routes: create with invitation, role, disable, delete; each action is logged", async (t) => {
  const { server, call, audit, invitations } = await adminServer();
  t.after(() => server.close());
  const created = await call("alex", "POST", "/users", { name: "Kim" });
  assert.equal(created.status, 201);
  assert.equal(created.body.user.role, "user");
  assert.ok(invitations.peek(created.body.invitation.code));
  const id = created.body.user.id;
  const promoted = await call("alex", "PATCH", `/users/${id}`, { role: "admin" });
  assert.equal(promoted.status, 200, JSON.stringify(promoted.body));
  assert.equal(promoted.body.user.role, "admin");
  assert.equal((await call("alex", "PATCH", `/users/${id}`, { disabled: true })).body.user.disabled, true);
  assert.equal(invitations.pending(id), null, "disabling cancels the invitation");
  assert.equal((await call("alex", "POST", `/users/${id}/invitation`)).status, 400);
  assert.equal((await call("alex", "PATCH", "/users/alex", { disabled: true })).status, 400);
  assert.equal((await call("alex", "PATCH", "/users/alex", { role: "user" })).status, 400);
  assert.equal((await call("alex", "DELETE", "/users/alex")).status, 400);
  assert.equal((await call("alex", "PATCH", "/users/nobody", { role: "admin" })).status, 404);
  assert.equal((await call("alex", "DELETE", `/users/${id}`)).status, 200);
  const actions = (await audit.list()).map((entry) => entry.action).reverse();
  assert.deepEqual(actions, ["user.create", "user.invite", "user.role", "user.disable", "user.remove"]);
  assert.deepEqual((await call("alex", "GET", "/audit?limit=2")).body.entries.map((entry) => entry.action), ["user.remove", "user.disable"]);
});

test("admin routes: revoking a share is validated and logged", async (t) => {
  const { server, call, audit, revoked } = await adminServer();
  t.after(() => server.close());
  assert.equal((await call("alex", "DELETE", "/shares", { kind: "bogus", key: "x", userId: "sam" })).status, 400);
  assert.equal((await call("alex", "DELETE", "/shares", { kind: "project", key: "project-atlas", userId: "kim" })).status, 404);
  assert.equal((await call("alex", "DELETE", "/shares", { kind: "project", key: "project-atlas", userId: "sam" })).status, 200);
  assert.equal(revoked.length, 2);
  assert.deepEqual((await audit.list()).map((entry) => [entry.action, entry.targetId]), [["share.revoke", "sam"]]);
});
