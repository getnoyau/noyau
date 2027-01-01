// SPDX-License-Identifier: AGPL-3.0-only
// Attacks by a member (and their agents) against another account, on the real isolated server. Everything must be refused.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import https from "node:https";
import path from "node:path";
import test from "node:test";
import WebSocket from "ws";
import { agentToken } from "./agent-tokens.js";
import { ATLAS, ORBIT, hasTmux, request, startServer } from "./test-support/real-server.js";

// Opens a terminal websocket; returns the HTTP status (101 = open).
function openTerminal(port, token, sessionId) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      host: "127.0.0.1", port, path: `/ws/terminal/${sessionId}`, rejectUnauthorized: false,
      headers: { authorization: `Bearer ${token}`, connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": crypto.randomBytes(16).toString("base64"), origin: `https://127.0.0.1:${port}`, host: `127.0.0.1:${port}` },
    });
    req.on("upgrade", (res, socket) => { socket.destroy(); resolve(res.statusCode); });
    req.on("response", (res) => { res.resume(); resolve(res.statusCode); });
    req.on("error", (error) => (error.code === "ECONNRESET" ? resolve(0) : reject(error)));
    req.end();
  });
}

test("a member and the member's agents never reach another account, even when cheating", { skip: !hasTmux && "tmux missing", timeout: 120_000 }, async (t) => {
  const server = await startServer(t, {
    async prepare({ dir, data }) {
      const atlasRoot = path.join(dir, "atlas");
      const orbitRoot = path.join(dir, "orbit");
      await fs.mkdir(atlasRoot, { recursive: true });
      await fs.mkdir(orbitRoot, { recursive: true });
      // Traps set by an agent of the shared project: links to the machine's key.
      await fs.symlink(path.join(data, "access-token"), path.join(atlasRoot, "fuite.png"));
      await fs.mkdir(path.join(data, "project-files", ATLAS), { recursive: true });
      await fs.symlink(path.join(data, "access-token"), path.join(data, "project-files", ATLAS, "fuite.txt"));
      await fs.writeFile(path.join(data, "project-files", ATLAS, "plan.txt"), "plan");
      const projects = JSON.parse(await fs.readFile(path.join(data, "projects.json"), "utf8"));
      projects[ATLAS].rootPath = atlasRoot;
      projects[ORBIT].rootPath = orbitRoot;
      await fs.writeFile(path.join(data, "projects.json"), JSON.stringify(projects));
      const sessions = JSON.parse(await fs.readFile(path.join(data, "sessions.json"), "utf8"));
      sessions["sam-agent"] = { profileId: "sam", projectId: ATLAS, name: "Agent de Sam", assistant: "claude", cwd: atlasRoot };
      await fs.writeFile(path.join(data, "sessions.json"), JSON.stringify(sessions));
    },
  });
  const { port, master, alex, sam, anyone } = server;
  const status = async (call) => (await call).status;
  const samAgent = anyone(agentToken(master, "sam-agent"));
  const alexAgent = anyone(agentToken(master, "alex-agent"));

  await t.test("an agent token speaks only for its own account", async () => {
    assert.equal((await samAgent("GET", "/api/profiles")).data.activeProfileId, "sam");
    const spoofed = await samAgent("GET", "/api/profiles", { headers: { "x-noyau-profile": "alex" } });
    assert.equal(spoofed.data.activeProfileId, "sam", "X-Noyau-Profile is ignored without the machine key");
    assert.equal(await status(samAgent("GET", `/api/projects/${ORBIT}/files`, { headers: { "x-noyau-profile": "alex" } })), 404);
    assert.equal(await status(samAgent("GET", "/api/sessions/alex-agent/autonomy")), 403, "outside the agent route policy");
    assert.equal(await status(anyone("")("GET", "/api/profiles", { headers: { "x-noyau-profile": "alex" } })), 401, "the header alone opens nothing");
  });

  await t.test("forged, moved or orphan agent tokens are refused", async () => {
    const signature = agentToken(master, "sam-agent").split(".")[1];
    assert.equal(await status(anyone(`nya_alex-agent.${signature}`)("GET", "/api/profiles")), 401, "a signature does not move to another agent");
    assert.equal(await status(anyone(agentToken("autre-cle", "alex-agent"))("GET", "/api/profiles")), 401, "signed with another key");
    assert.equal(await status(anyone(agentToken(master, "agent-supprime"))("GET", "/api/profiles")), 401, "an agent that no longer exists");
    assert.equal(await status(anyone("nya_../../access-token.x")("GET", "/api/profiles")), 401);
  });

  await t.test("an agent, even an admin's, cannot use what is kept for people", async () => {
    assert.equal(await status(alexAgent("GET", "/api/admin/users")), 403, "administration needs a person");
    assert.notEqual(await status(alexAgent("POST", "/api/hooks/notify", { json: { source: "claude", sessionId: "alex-agent", event: {} } })), 403, "an isolated agent reports its own turn");
    assert.equal(await status(alexAgent("POST", "/api/hooks/notify", { json: { source: "claude", sessionId: "sam-agent", event: {} } })), 403, "never another agent's turn");
    assert.equal(await status(samAgent("POST", "/api/hooks/claude-statusline", { json: {} })), 403);
  });

  await t.test("paths: ../ and symbolic links never leave the project", async () => {
    for (const who of [sam, alex, samAgent]) {
      for (const name of ["..%2F..%2Faccess-token", "fuite.txt", "%2E%2E%2Faccess-token"]) {
        const answer = await who("GET", `/api/projects/${ATLAS}/files/${name}`);
        assert.ok(answer.status >= 400, `${name} → ${answer.status}`);
        assert.ok(!JSON.stringify(answer.data || "").includes(master), "the key never leaks");
      }
      const files = (await who("GET", `/api/projects/${ATLAS}/files`)).data.files.map((file) => file.name);
      assert.ok(files.includes("plan.txt") && !files.includes("fuite.txt"), "links are not listed");
      const atlasRoot = path.join(server.dir, "atlas");
      for (const target of [path.join(atlasRoot, "fuite.png"), path.join(atlasRoot, "..", "data", "access-token")]) {
        const answer = await who("GET", `/api/projects/${ATLAS}/image-file?path=${encodeURIComponent(target)}`);
        assert.ok(answer.status >= 400, `${target} → ${answer.status}`);
      }
    }
    assert.equal(await status(sam("GET", `/api/projects/${ATLAS}/files/plan.txt`)), 200, "a real file still opens");
  });

  await t.test("the terminal of someone else's agent stays closed", async () => {
    const created = await alex("POST", "/api/sessions", { json: { assistant: "shell", name: "Terminal d'Alex", projectId: ORBIT } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const id = created.data.session?.id || created.data.id;
    assert.equal(await openTerminal(port, master, id), 101, "the owner opens it");
    assert.notEqual(await openTerminal(port, await loginSam(port), id), 101, "another member does not");
    assert.notEqual(await openTerminal(port, agentToken(master, "sam-agent"), id), 101, "nor the member's agent");
    assert.equal(await status(sam("POST", `/api/sessions/${id}/input`, { json: { text: "cat ~/.claude/.credentials.json\n" } })), 404);
    assert.equal(await status(sam("DELETE", `/api/sessions/${id}`)), 404);
  });

  await t.test("a member cannot stop processes outside their own agents", async () => {
    const victim = spawn("sleep", ["60"], { stdio: "ignore" });
    t.after(() => victim.kill());
    for (const who of [sam, samAgent]) {
      assert.equal(await status(who("POST", "/api/system/resources/kill", { json: { pid: victim.pid } })), 403);
      assert.ok((await status(who("POST", "/api/system/resources/kill", { json: { sessionId: "alex-agent" } }))) >= 400, "nor another account's agent");
    }
    assert.equal(victim.exitCode, null, "the process is still running");
    assert.doesNotThrow(() => process.kill(victim.pid, 0));
  });

  await t.test("a new member gets no agent, no full access and no admin tool until an admin grants them", async () => {
    const invite = (await alex("POST", "/api/admin/users", { json: { name: "Lou" } })).data.invitation;
    const lou = anyone((await anyone("")("POST", "/api/auth/invitation", { json: { code: invite.code, password: "motdepasse-lou-1" } })).data.token);
    assert.deepEqual((await alex("GET", "/api/admin/users")).data.users.find((user) => user.id === "lou").grants, { agents: false, fullAccess: false, terminal: false, agentTools: false, vault: false, chrome: false });
    const refused = await lou("POST", "/api/sessions", { json: { assistant: "codex", name: "Essai" } });
    assert.equal(refused.status, 403);
    assert.match(refused.data.error, /administrator/);
    const vault = await lou("GET", `/api/projects/${ATLAS}/vault/status`);
    assert.equal(vault.status, 403);
    assert.equal(vault.data.grant, "vault");
    assert.equal((await lou("POST", "/api/agent-tools/chrome", { json: {} })).data?.grant, "chrome");

    assert.equal(await status(alex("PATCH", "/api/admin/users/lou", { json: { grants: { agents: true }, confirmUnsandboxed: true } })), 200);
    const yolo = await lou("POST", "/api/sessions", { json: { assistant: "codex", name: "Essai", yolo: true } });
    assert.equal(yolo.status, 403, "agents yes, but not without command approval");
    assert.match(yolo.data.error, /full access/i);
    assert.equal((await lou("POST", "/api/sessions", { json: { assistant: "shell", name: "Essai" } })).status, 403, "the machine terminal stays for admins");
    const audit = (await alex("GET", "/api/admin/audit")).data.entries;
    assert.equal(audit[0].action, "user.grants");
  });

  await t.test("revoking a right or a share cuts an agent that is already running, at the next request", async () => {
    assert.equal(await status(samAgent("GET", `/api/projects/${ATLAS}/files`)), 200);
    assert.equal(await status(alex("PATCH", "/api/admin/users/sam", { json: { grants: { agents: false } } })), 200);
    assert.equal(await status(samAgent("GET", "/api/profiles")), 401, "agents suspended: the token is dead");
    assert.equal(await status(sam("GET", "/api/profiles")), 200, "the person keeps their own access");
    assert.equal((await sam("POST", "/api/sessions", { json: { assistant: "codex", name: "Essai" } })).status, 403);
    assert.equal(await status(alex("PATCH", "/api/admin/users/sam", { json: { grants: { agents: true } } })), 200);
    assert.equal(await status(samAgent("GET", "/api/profiles")), 200, "granted again, it works again");

    assert.equal(await status(alex("DELETE", "/api/admin/shares", { json: { kind: "project", key: ATLAS, userId: "sam" } })), 200);
    assert.equal(await status(samAgent("GET", `/api/projects/${ATLAS}/files`)), 404, "share removed: the running agent loses the project at once");
    assert.equal(await status(sam("GET", `/api/projects/${ATLAS}/files`)), 404);
  });
});

async function loginSam(port) {
  return (await request(port, "", "POST", "/api/auth", { json: { identifier: "sam", password: "motdepasse-test-1" } })).data.token;
}

// Opens a terminal websocket and keeps it open; resolve(null) if refused.
function holdTerminal(port, token, sessionId) {
  return new Promise((resolve) => {
    const socket = new WebSocket(`wss://127.0.0.1:${port}/ws/terminal/${sessionId}`, { rejectUnauthorized: false, headers: { authorization: `Bearer ${token}`, origin: `https://127.0.0.1:${port}` } });
    socket.closed = new Promise((done) => socket.on("close", (code, reason) => done(code === 4403 ? code : `${code} ${reason}`.trim())));
    socket.on("message", (raw) => { socket.last = String(raw).slice(-200); });
    socket.on("open", () => resolve(socket));
    socket.on("error", () => resolve(null));
  });
}

// Cases from the independent security review: bypasses via case, trailing slash, a free command or an agent replacement.
test("routing tricks, free commands and agent replacement never get around a right", { skip: !hasTmux && "tmux missing", timeout: 120_000 }, async (t) => {
  const server = await startServer(t, {
    async prepare({ data }) {
      const sessions = JSON.parse(await fs.readFile(path.join(data, "sessions.json"), "utf8"));
      sessions["sam-agent"] = { profileId: "sam", projectId: ATLAS, name: "Agent de Sam", assistant: "claude", cwd: data, agentId: "agent-de-sam" };
      sessions["sam-archive"] = { profileId: "sam", name: "Ancien agent de Sam", assistant: "claude", cwd: data, archived: true };
      await fs.writeFile(path.join(data, "sessions.json"), JSON.stringify(sessions));
    },
  });
  const { port, master, alex, sam, anyone, dir } = server;
  const status = async (call) => (await call).status;
  const samAgent = anyone(agentToken(master, "sam-agent"));
  // Sam: agents yes, nothing else.
  assert.equal(await status(alex("PATCH", "/api/admin/users/sam", { json: { grants: { agents: true, fullAccess: false, terminal: false, agentTools: false, vault: false, chrome: false } } })), 200);

  await t.test("letter case and a trailing slash reach no route behind a right", async () => {
    for (const [method, url] of [["POST", "/api/AGENT-TOOLS/chrome"], ["POST", "/api/agent-tools/Chrome"], ["POST", "/api/agent-tools/chrome/"], ["GET", "/api/Vault/names"], ["GET", "/api/vault/names/"], ["GET", `/api/projects/${ATLAS}/Vault/status`], ["POST", "/api/agent-tools/Claude-Design"], ["POST", "/api/agent-tools/claude-design/"]]) {
      const answer = await sam(method, url, { json: {} });
      assert.ok(answer.status === 403 || answer.status === 404, `${method} ${url} → ${answer.status}`);
    }
    assert.equal((await sam("GET", "/api/vault/names")).data?.grant, "vault", "the exact path is refused by the right");
    for (const [method, url] of [["POST", "/api/agent-tools/agents/nobody/send/"], ["POST", "/api/Agent-Tools/agents/create"], ["POST", "/api/agent-tools/AGENTS/create"], ["POST", "/api/agent-tools/team/"]]) {
      const answer = await samAgent(method, url, { json: { message: "salut", name: "z", assistant: "codex" } });
      assert.ok(answer.status === 403 || answer.status === 404, `agent ${method} ${url} → ${answer.status}`);
    }
    assert.equal((await samAgent("POST", "/api/agent-tools/agents/create", { json: { name: "z", assistant: "codex" } })).data?.grant, "agentTools");
  });

  await t.test("another agent's memory needs the inter-agent right; one's own does not", async () => {
    for (const url of ["/api/agent-tools/agents/alex-agent/memory/notes", "/api/agent-tools/agents/atlas-agent/memory", "/api/agent-tools/agents/atlas-agent/memory/history"]) {
      assert.equal((await samAgent("GET", url)).data?.grant, "agentTools", url);
    }
    assert.equal((await samAgent("PUT", "/api/agent-tools/agents/atlas-agent/memory", { json: { text: "pirate" } })).data?.grant, "agentTools");
    for (const own of ["sam-agent", "agent-de-sam"]) assert.notEqual((await samAgent("GET", `/api/agent-tools/agents/${own}/memory/notes`)).data?.grant, "agentTools", own);
  });

  await t.test("a free command or an ACP agent is a machine terminal: refused without that right", async () => {
    for (const json of [{ assistant: "custom", name: "c", customCommand: { command: "bash" } }, { assistant: "acp", name: "a", customCommand: { command: "bash" } }, { assistant: "shell", name: "s" }]) {
      const answer = await sam("POST", "/api/sessions", { json });
      assert.equal(answer.status, 403, `${json.assistant} → ${answer.status}`);
      assert.match(answer.data.error, /terminal/i);
    }
  });

  await t.test("a member cannot take over someone else's agent by replacing it", async () => {
    const victim = await alex("POST", "/api/sessions", { json: { assistant: "shell", name: "alex-private", cwd: dir } });
    assert.equal(victim.status, 201, JSON.stringify(victim.data));
    const id = victim.data.session.id;
    for (const assistant of ["claude", "codex", "custom"]) {
      const hijack = await sam("POST", "/api/sessions", { json: { assistant, customCommand: { command: "bash" }, name: "pwn", replaceId: id } });
      assert.equal(hijack.status, 404, `${assistant} → ${hijack.status} ${JSON.stringify(hijack.data)}`);
    }
    assert.equal(await status(sam("POST", "/api/sessions", { json: { assistant: "claude", name: "pwn", replaceId: "atlas-agent" } })), 403, "nor a shared project's agent");
    const owned = (await alex("GET", "/api/sessions")).data.sessions.find((session) => session.id === id);
    assert.equal(owned?.name, "alex-private", "the agent is still Alex's");
    assert.ok(!(await sam("GET", "/api/sessions")).data.sessions.some((session) => session.id === id));
    const internal = await alex("POST", "/api/sessions", { json: { assistant: "shell", name: "interne", cwd: dir, threadId: "x", transcriptPath: "/etc/passwd", agentId: "alex-agent", codexAccountId: "../../x" } });
    assert.equal(internal.status, 201, "internal fields are ignored, not trusted");
    assert.notEqual(internal.data.session.agentId, "alex-agent");
  });

  await t.test("agent tokens: header only, never for an archived agent", async () => {
    const token = agentToken(master, "sam-agent");
    assert.equal(await status(samAgent("GET", "/api/profiles")), 200);
    assert.equal(await status(anyone("")("GET", `/api/profiles?token=${encodeURIComponent(token)}`)), 401, "never in the address");
    assert.equal(await status(anyone(agentToken(master, "sam-archive"))("GET", "/api/profiles")), 401, "archived agent");
  });

  await t.test("an open terminal socket is closed as soon as the share is removed", async () => {
    const created = await alex("POST", "/api/sessions", { json: { assistant: "shell", name: "Terminal partagé", projectId: ATLAS } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const samToken = (await request(port, "", "POST", "/api/auth", { json: { identifier: "sam", password: "motdepasse-test-1" } })).data.token;
    const socket = await holdTerminal(port, samToken, created.data.session.id);
    assert.ok(socket, "Sam opens it while the project is shared");
    assert.equal(await status(alex("DELETE", "/api/admin/shares", { json: { kind: "project", key: ATLAS, userId: "sam" } })), 200);
    let limit;
    const code = await Promise.race([socket.closed, new Promise((resolve) => { limit = setTimeout(() => resolve("still open"), 30_000); })]);
    clearTimeout(limit);
    assert.equal(code, 4403, `closed by the server, without waiting for Sam to type (last message: ${socket.last})`);
    assert.equal(await holdTerminal(port, samToken, created.data.session.id), null, "and it does not open again");
  });
});
