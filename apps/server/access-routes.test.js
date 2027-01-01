// SPDX-License-Identifier: AGPL-3.0-only
// Refusals per route family, against the real server on an isolated port and data folder (fictitious profiles only).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { ATLAS, ORBIT, freePort, hasTmux, request, root, startServer } from "./test-support/real-server.js";
import { shortTmpDir } from "./test-support/short-tmp.js";
import { killTmuxServer } from "./test-support/killed.js";

test("every route family refuses what a profile may not reach", { skip: !hasTmux && "tmux missing", timeout: 180_000 }, async (t) => {
  const { alex, sam, kim, anyone } = await startServer(t);
  const status = async (call) => (await call).status;

  await t.test("admin centre", async () => {
    assert.equal(await status(sam("POST", "/api/profiles", { json: { name: "Lou" } })), 403);
    assert.equal(await status(sam("GET", "/api/system/storage")), 403);
    const listing = (await sam("GET", "/api/profiles")).data;
    assert.equal(listing.isAdmin, false);
    const other = listing.profiles.find((profile) => profile.id !== listing.activeProfileId);
    assert.ok(other.theme && other.appearance, "another account's look can be copied");
    assert.deepEqual(Object.keys(other).sort(), ["appearance", "avatarUrl", "disabled", "id", "name", "primary", "role", "theme"], "nothing beyond name, role, look and photo");
  });

  await t.test("projects", async () => {
    const ids = (await sam("GET", "/api/projects")).data.projects.map((project) => project.id);
    assert.ok(ids.includes(ATLAS) && !ids.includes(ORBIT), "Sam sees Atlas, not Orbit");
    assert.equal(await status(sam("GET", `/api/projects/${ORBIT}/chat`)), 404);
    assert.equal(await status(kim("POST", `/api/projects/${ATLAS}/chat`, { json: { text: "x" } })), 403, "read-only");
    assert.equal(await status(kim("PUT", `/api/projects/${ATLAS}/tracking/main`, { json: { title: "x" } })), 403);
    assert.equal(await status(sam("PATCH", `/api/projects/${ORBIT}`, { json: { name: "x" } })), 404);
    assert.equal(await status(sam("DELETE", `/api/projects/${ORBIT}`)), 404);
  });

  await t.test("agents", async () => {
    assert.equal(await status(kim("GET", "/api/sessions/alex-agent/autonomy")), 404);
    assert.equal(await status(kim("GET", "/api/sessions/atlas-agent/autonomy")), 200);
    assert.equal(await status(kim("PATCH", "/api/sessions/alex-agent", { json: { name: "x" } })), 404);
    assert.equal(await status(kim("PATCH", "/api/sessions/atlas-agent", { json: { name: "x" } })), 403);
    assert.equal(await status(sam("DELETE", "/api/sessions/atlas-agent")), 403, "only the owner deletes an agent");
    assert.equal(await status(kim("POST", "/api/map/agents/atlas-agent/message", { json: { message: "x" } })), 403);
  });

  await t.test("work on it (editor, ssh, clone)", async () => {
    assert.equal(await status(kim("GET", "/api/sessions/alex-agent/remote-access")), 404);
    assert.equal(await status(sam("GET", `/api/projects/${ORBIT}/remote-access`)), 404);
    const member = await kim("GET", "/api/sessions/atlas-agent/remote-access");
    assert.equal(member.status, 200);
    assert.equal(member.data.shell, null, "a member never gets the server folder or ssh login");
    assert.equal((await sam("GET", `/api/projects/${ATLAS}/remote-access`)).data.shell, null);
    const admin = (await alex("GET", "/api/sessions/atlas-agent/remote-access")).data;
    assert.equal(admin.shell?.tmux?.session, "atlas-agent");
  });

  await t.test("files", async () => {
    assert.equal(await status(alex("POST", `/api/projects/${ORBIT}/files/folders`, { json: { name: "Maquettes" } })), 201);
    assert.equal(await status(alex("POST", `/api/projects/${ORBIT}/files`, { form: { file: { name: "logo.png", content: "x" }, folder: "Maquettes" } })), 201);
    assert.equal(await status(alex("POST", `/api/projects/${ORBIT}/files`, { form: { file: { name: "bail.pdf", content: "x" } } })), 201);
    assert.equal(await status(sam("GET", `/api/projects/${ORBIT}/files`)), 404);
    assert.equal(await status(alex("PUT", `/api/projects/${ORBIT}/files/folders/Maquettes/sharing`, { json: { sharing: { mode: "users", users: [{ id: "sam", access: "read" }] } } })), 200);
    assert.deepEqual((await sam("GET", `/api/projects/${ORBIT}/files`)).data.files.map((file) => file.name), ["logo.png"]);
    assert.equal(await status(sam("GET", `/api/projects/${ORBIT}/files/bail.pdf`)), 404);
    assert.equal(await status(sam("DELETE", `/api/projects/${ORBIT}/files/logo.png`)), 403);
    assert.equal(await status(sam("POST", `/api/projects/${ORBIT}/files/folders`, { json: { name: "X" } })), 404);
    assert.equal(await status(kim("GET", `/api/projects/${ORBIT}/files`)), 404);
    assert.equal(await status(kim("POST", `/api/projects/${ATLAS}/files/folders`, { json: { name: "X" } })), 403);
  });

  await t.test("todo", async () => {
    const created = (await alex("POST", "/api/todos", { json: { text: "Privée" } })).data;
    const id = created.todo?.id || created.todos?.find((todo) => todo.text === "Privée")?.id;
    assert.ok(id);
    assert.ok(!(await sam("GET", "/api/todos")).data.todos.some((todo) => todo.text === "Privée"));
    assert.equal(await status(sam("PATCH", `/api/todos/${id}`, { json: { text: "x" } })), 404);
    assert.equal(await status(sam("DELETE", `/api/todos/${id}`)), 404);
    assert.equal(await status(sam("POST", "/api/todos", { json: { text: "x", projectId: ORBIT } })), 404);
    assert.equal(await status(kim("POST", "/api/todos", { json: { text: "x", projectId: ATLAS } })), 403);
  });

  await t.test("automations", async () => {
    const { data } = await alex("POST", "/api/automations", { json: { name: "Veille", prompt: "Point", enabled: false, trigger: { type: "every", everyMinutes: 60 }, destination: { mode: "fresh" } } });
    const id = data.task.id;
    assert.ok(!(await sam("GET", "/api/automations")).data.tasks.some((task) => task.id === id));
    assert.equal(await status(sam("PATCH", `/api/automations/${id}`, { json: { name: "x" } })), 404);
    assert.equal(await status(sam("DELETE", `/api/automations/${id}`)), 404);
    assert.equal(await status(sam("POST", `/api/automations/${id}/run`)), 404);
  });

  await t.test("usage", async () => {
    assert.equal(await status(sam("GET", "/api/usage")), 403);
    assert.equal(await status(sam("PUT", "/api/usage/prices/gpt-5.5", { json: { input: 1, output: 1, cacheWrite: 0, cacheRead: 0 } })), 403);
  });

  await t.test("engine hooks, voice, agent tools and history stay per account", async () => {
    assert.equal(await status(sam("POST", "/api/hooks/notify", { json: { source: "claude", sessionId: "atlas-agent", event: {} } })), 403, "only the machine's agents call the hooks");
    assert.equal(await status(sam("POST", "/api/hooks/claude-statusline", { json: {} })), 403);
    assert.notEqual(await status(alex("POST", "/api/hooks/notify", { json: { source: "claude", sessionId: "atlas-agent", event: {} } })), 403);

    const mine = (await alex("POST", "/api/voice/simulate", { json: { text: "noyau ouvre le projet orbit" } })).data.command;
    assert.equal(mine?.id, ORBIT, "the owner reaches Orbit by voice");
    const theirs = (await kim("POST", "/api/voice/simulate", { json: { text: "noyau ouvre le projet orbit" } })).data.command;
    assert.notEqual(theirs?.id, ORBIT, "voice only knows the speaker's projects");

    const hidden = await sam("POST", "/api/agent-tools/agents/create", { json: { projectId: ORBIT, assistant: "codex", prompt: "x" } });
    assert.ok(hidden.status >= 400);
    assert.doesNotMatch(hidden.data.error, /« Orbit »/, "errors never list other people's projects");
    const readOnly = await kim("POST", "/api/agent-tools/agents/create", { json: { projectId: ATLAS, assistant: "codex", prompt: "x" } });
    assert.match(readOnly.data.error, /read-only/);

    const cleared = await kim("POST", "/api/sessions/clear-history", { json: { password: "motdepasse-test-1" } });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.data.clearedSessions, 0, "shared agents belong to their owner");
    assert.equal(cleared.data.purgedProviderFiles, 0, "engine histories are shared by the machine");

    assert.equal(await status(kim("POST", "/api/map/scan", { json: { project: ATLAS } })), 403, "reading a project does not rescan it");
    assert.equal(await status(sam("PUT", "/api/thread-settings", { json: { autoSettleDays: 1 } })), 403, "machine-wide settings are for admins");
    assert.equal(await status(sam("POST", "/api/ai/workers/local/check")), 403);
    const outside = await sam("POST", "/api/sessions", { json: { assistant: "shell", name: "Essai", cwd: "/etc" } });
    assert.equal(outside.status, 403, "an agent stays inside the person's projects");
    assert.equal(await status(kim("POST", "/api/sessions", { json: { assistant: "shell", name: "Essai", projectId: ATLAS } })), 403, "no new agent in a read-only project");
  });

  await t.test("an admin never picks the password of an active account, and only the main account may have none", async () => {
    for (const call of [alex("PATCH", "/api/profiles/sam", { json: { password: "choisi-par-admin-1" } }), alex("POST", "/api/profiles/sam/password", { json: { password: "choisi-par-admin-1" } })]) {
      const refused = await call;
      assert.equal(refused.status, 403);
      assert.equal(refused.data.code, "use-reset-link");
    }
    assert.equal((await sam("PATCH", "/api/profiles/sam", { json: { password: "" } })).data.code, "password-required");
    assert.equal(await status(sam("POST", "/api/profiles/sam/password", { json: { password: null } })), 400);
    assert.equal(await status(sam("GET", "/api/profiles")), 200, "the refused changes left the session alone");
  });

  await t.test("admin control centre", async () => {
    for (const url of ["/api/admin/users", "/api/admin/shares", "/api/admin/audit"]) assert.equal(await status(sam("GET", url)), 403, url);
    assert.equal(await status(sam("POST", "/api/admin/users", { json: { name: "Lou" } })), 403);
    assert.equal(await status(sam("DELETE", "/api/admin/shares", { json: { kind: "project", key: ATLAS, userId: "kim" } })), 403);

    const users = (await alex("GET", "/api/admin/users")).data.users;
    const samRow = users.find((user) => user.id === "sam");
    assert.ok(samRow.activity.lastLoginAt, "logins are tracked");
    assert.equal(samRow.hasPassword, true);
    assert.equal(users.find((user) => user.id === "alex").usage.projects, 2);
    const shares = (await alex("GET", "/api/admin/shares")).data.shares;
    assert.deepEqual(shares.find((share) => share.key === ATLAS).users.map((user) => user.id), ["sam", "kim"]);

    const created = await alex("POST", "/api/admin/users", { json: { name: "Lou" } });
    assert.equal(created.status, 201);
    const { code } = created.data.invitation;
    const guest = anyone("");
    assert.equal((await guest("GET", `/api/auth/invitation?code=${code}`)).data.profile.name, "Lou");
    const accepted = await guest("POST", "/api/auth/invitation", { json: { code, password: "motdepasse-lou-1" } });
    assert.equal(accepted.status, 200);
    assert.equal(await status(guest("POST", "/api/auth/invitation", { json: { code, password: "motdepasse-lou-2" } })), 404, "single use");
    const lou = anyone(accepted.data.token);
    assert.equal(await status(lou("GET", `/api/projects/${ATLAS}/files`)), 404, "a new user sees nothing");
    assert.equal((await lou("GET", "/api/projects")).data.projects.length, 0);
    assert.equal(await status(lou("GET", "/api/admin/users")), 403);

    assert.equal(await status(alex("PATCH", "/api/admin/users/lou", { json: { disabled: true } })), 200);
    assert.equal(await status(lou("GET", "/api/profiles")), 401, "a disabled account is signed out at once");

    assert.equal(await status(kim("GET", `/api/projects/${ATLAS}/files`)), 200);
    assert.equal(await status(alex("DELETE", "/api/admin/shares", { json: { kind: "project", key: ATLAS, userId: "kim" } })), 200);
    assert.equal(await status(kim("GET", `/api/projects/${ATLAS}/files`)), 404, "a revoked share closes access at once");
    assert.equal(await status(sam("GET", `/api/projects/${ATLAS}/files`)), 200);

    const actions = (await alex("GET", "/api/admin/audit")).data.entries.map((entry) => entry.action);
    assert.deepEqual(actions.slice(0, 5), ["share.revoke", "user.disable", "user.invite-accept", "user.invite", "user.create"]);
  });

  await t.test("sign-in: identifier, no account list, throttling, sessions", async () => {
    const guest = anyone("");
    const listing = (await guest("GET", "/api/auth/profiles")).data;
    assert.deepEqual(listing.profiles, [], "the login screen lists no account by default");
    assert.equal(listing.signup, "closed");
    assert.equal((await guest("POST", "/api/auth", { json: { identifier: "Sam", password: "motdepasse-test-1" } })).status, 200, "display name works");
    assert.equal((await guest("POST", "/api/auth", { json: { identifier: "sam", password: "motdepasse-test-1" } })).status, 200, "account id works");
    assert.equal((await guest("POST", "/api/auth", { json: { password: "motdepasse-test-1" } })).status, 401, "a password alone never picks an account");
    assert.equal((await guest("POST", "/api/auth", { json: { identifier: "personne", password: "x" } })).data.code, "invalid-credentials");

    assert.equal(await status(alex("PATCH", "/api/admin/users/kim", { json: { email: "Kim@Exemple.test" } })), 200);
    const byMail = await guest("POST", "/api/auth", { json: { identifier: "kim@exemple.test", password: "motdepasse-test-1", remember: true } });
    assert.equal(byMail.status, 200, "email works, case-insensitive");
    assert.match(byMail.headers["set-cookie"].join(";"), /Max-Age=\d{6,}/, "remember me keeps the cookie");
    const kimPhone = anyone(byMail.data.token);
    const mine = (await kimPhone("GET", "/api/auth/sessions")).data.sessions;
    assert.ok(mine.length >= 2 && mine.every((session) => session.profileId === "kim"), "each person sees only their own sessions");
    assert.equal(await status(sam("DELETE", `/api/auth/sessions/${mine[0].id}`)), 404, "nobody closes someone else's session");

    const all = (await alex("GET", "/api/admin/sessions")).data.sessions;
    assert.ok(all.some((session) => session.profileId === "kim") && all.every((session) => !("token" in session)));
    assert.equal(await status(sam("GET", "/api/admin/sessions")), 403);
    assert.equal(await status(alex("POST", "/api/admin/users/kim/sign-out")), 200);
    assert.equal(await status(kimPhone("GET", "/api/projects")), 401, "forced sign-out ends every session");
    assert.equal(await status(kim("GET", "/api/projects")), 401, "including tokens issued before");

    for (let i = 0; i < 5; i += 1) await guest("POST", "/api/auth", { json: { identifier: "kim", password: "mauvais-mot-de-passe" } });
    assert.equal((await guest("POST", "/api/auth", { json: { identifier: "kim", password: "motdepasse-test-1" } })).status, 429, "five misses lock the identifier");

    const reset = await alex("POST", "/api/admin/users/sam/reset-link");
    assert.equal(reset.data.invitation.kind, "reset");
    assert.equal((await guest("GET", `/api/auth/invitation?code=${reset.data.invitation.code}`)).data.kind, "reset");
    const renewed = await guest("POST", "/api/auth/invitation", { json: { code: reset.data.invitation.code, password: "motdepasse-sam-2" } });
    assert.equal(renewed.status, 200);
    assert.equal(await status(sam("GET", "/api/projects")), 401, "a reset signs the other devices out");
    assert.equal((await guest("POST", "/api/auth", { json: { identifier: "sam", password: "motdepasse-sam-2" } })).status, 200);
  });

  await t.test("sign-up modes and the optional account picker", async () => {
    const guest = anyone("");
    assert.equal((await guest("POST", "/api/auth/signup", { json: { name: "Orbit", email: "orbit@exemple.test", password: "motdepasse-orbit-1" } })).status, 403, "closed by default");
    assert.equal(await status(alex("PUT", "/api/admin/settings", { json: { signup: "approval", picker: true } })), 200);
    const invalidEmail = await guest("POST", "/api/auth/signup", { json: { name: "Orbit", email: "invalid", password: "motdepasse-orbit-1" } });
    assert.equal(invalidEmail.status, 400);
    assert.equal(invalidEmail.data.error, "Invalid email address.");
    const missingName = await guest("POST", "/api/auth/signup", { json: { email: "orbit@exemple.test", password: "motdepasse-orbit-1" } });
    assert.equal(missingName.status, 400);
    assert.equal(missingName.data.error, "Profile name required.");
    const asked = await guest("POST", "/api/auth/signup", { json: { name: "Orbit", email: "orbit@exemple.test", password: "motdepasse-orbit-1" } });
    assert.equal(asked.status, 202);
    assert.equal(asked.data.token, undefined, "no session before approval");
    assert.equal((await guest("POST", "/api/auth", { json: { identifier: "orbit@exemple.test", password: "motdepasse-orbit-1" } })).data.code, "profile-pending");
    assert.equal((await guest("POST", "/api/auth/signup", { json: { name: "Orbit 2", email: "orbit@exemple.test", password: "motdepasse-orbit-1" } })).status, 400, "one account per email");
    const picker = (await guest("GET", "/api/auth/profiles")).data.profiles;
    assert.ok(picker.length && !picker.some((profile) => profile.id === "orbit"), "the picker hides pending accounts");
    assert.ok(picker.every((profile) => Object.keys(profile).sort().join() === "avatarUrl,id,name,primary,theme"));
    assert.equal(await status(alex("POST", "/api/admin/users/orbit/approve")), 200);
    assert.equal((await guest("POST", "/api/auth", { json: { identifier: "orbit@exemple.test", password: "motdepasse-orbit-1" } })).status, 200);
    await alex("PUT", "/api/admin/settings", { json: { signup: "closed", picker: false } });
  });

  await t.test("per-account engines and agent limit", async () => {
    assert.equal(await status(alex("PATCH", "/api/admin/users/sam", { json: { limits: { engines: ["codex"], maxAgents: 5 } } })), 200);
    const token = (await anyone("")("POST", "/api/auth", { json: { identifier: "sam", password: "motdepasse-sam-2" } })).data.token;
    const refused = await anyone(token)("POST", "/api/sessions", { json: { assistant: "claude", name: "Essai" } });
    assert.equal(refused.status, 403);
    assert.match(refused.data.error, /not allowed/);
  });
});

test("first run: a one-time setup code, separate from the access key, creates the admin and disappears", { timeout: 180_000 }, async (t) => {
  const dir = await shortTmpDir("noyau-setup-code-");
  const data = path.join(dir, "data");
  for (const sub of ["home", "tmux", "data"]) await fs.mkdir(path.join(dir, sub), { recursive: true });
  const port = await freePort();
  const env = { PATH: process.env.PATH, HOME: path.join(dir, "home"), TMUX_TMPDIR: path.join(dir, "tmux"), NOYAU_POWER: "off", NOYAU_DATA_DIR: data, PORT: String(port), NOYAU_HTTPS_PORT: String(await freePort()), HOST: "127.0.0.1", NODE_ENV: "test" };
  const child = spawn(process.execPath, ["apps/server/index.js"], { cwd: root, env, stdio: ["ignore", "ignore", "ignore"] });
  t.after(async () => { const exited = new Promise((resolve) => child.once("exit", resolve)); child.kill(); await exited; killTmuxServer(env); await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
  for (const deadline = Date.now() + 75_000; Date.now() < deadline && !(await request(port, "", "GET", "/api/auth/status").then(() => true, () => false));) await new Promise((resolve) => setTimeout(resolve, 250));
  const file = path.join(data, "setup-code");
  const code = (await fs.readFile(file, "utf8")).trim();
  assert.match(code, /^[a-f0-9]{32}$/);
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert.notEqual(code, (await fs.readFile(path.join(data, "access-token"), "utf8")).trim(), "the setup code is not the access key");
  assert.equal((await request(port, "", "GET", "/api/auth/profiles")).data.setupNeeded, true);
  assert.equal((await request(port, "", "POST", "/api/setup", { json: { code: "0".repeat(32), name: "Alex", password: "motdepasse-alex-1" } })).status, 401);
  const done = await request(port, "", "POST", "/api/setup", { json: { code, name: "Alex", email: "alex@exemple.test", password: "motdepasse-alex-1" } });
  assert.equal(done.status, 200);
  assert.equal(done.data.profile.role, "admin");
  await assert.rejects(fs.stat(file), "used once, then removed");
  assert.equal((await request(port, "", "POST", "/api/setup", { json: { code, name: "Sam", password: "motdepasse-sam-1" } })).status, 409);
  assert.equal((await request(port, "", "POST", "/api/auth", { json: { identifier: "alex@exemple.test", password: "motdepasse-alex-1" } })).status, 200);
});
