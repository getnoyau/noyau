// SPDX-License-Identifier: AGPL-3.0-only
// Real server: an administrator's own agent runs in the sandbox once isolation is on, and nowhere else.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { bwrapAvailable } from "./sandbox.js";
import { ATLAS, hasTmux, ORBIT, startServer } from "./test-support/real-server.js";

const exec = promisify(execFile);
const skip = (!hasTmux && "tmux missing") || (!bwrapAvailable() && "bwrap unavailable");
const SETTING = "/api/system/agent-isolation";

// The engine is a plain shell, so a test can ask what the agent sees.
async function server(t, env = {}) {
  let fakeClaude;
  const started = await startServer(t, {
    env: { ...env, get CLAUDE_BIN() { return fakeClaude; } },
    async prepare({ dir, data }) {
      const home = path.join(dir, "home");
      fakeClaude = path.join(dir, "claude");
      await fs.writeFile(fakeClaude, "#!/bin/sh\nexec sh\n", { mode: 0o755 });
      await fs.mkdir(path.join(home, ".ssh"), { recursive: true });
      await fs.writeFile(path.join(home, ".ssh", "id_ed25519"), "test private key");
      await fs.mkdir(path.join(home, ".aws"));
      await fs.writeFile(path.join(home, ".aws", "credentials"), "test cloud key");
      await fs.mkdir(path.join(home, ".claude"));
      await fs.writeFile(path.join(home, ".claude", ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "owner-test-token", expiresAt: Date.now() + 8 * 3600_000 } }), { mode: 0o600 });
      for (const name of ["atlas", "orbit"]) {
        const folder = path.join(home, "projects", name);
        await fs.mkdir(folder, { recursive: true });
        execFileSync("git", ["init", "-q", folder]);
        await fs.writeFile(path.join(folder, ".env"), "TEST_SECRET=1\n");
      }
      const projects = JSON.parse(await fs.readFile(path.join(data, "projects.json"), "utf8"));
      projects[ATLAS].rootPath = path.join(home, "projects", "atlas");
      projects[ORBIT].rootPath = path.join(home, "projects", "orbit");
      await fs.writeFile(path.join(data, "projects.json"), JSON.stringify(projects));
    },
  });
  const tmux = async (...args) => (await exec("tmux", args, { env: { PATH: process.env.PATH, TMUX_TMPDIR: path.join(started.dir, "tmux") } })).stdout;
  let mark = 0;
  const ask = async (id, command) => {
    mark += 1;
    for (let i = 0; i < 40 && !(await tmux("capture-pane", "-p", "-t", `=${id}:0.0`).catch(() => "")).trim(); i += 1) await new Promise((resolve) => setTimeout(resolve, 250));
    await tmux("send-keys", "-t", `=${id}:0.0`, "-l", `${command}; echo END-${mark}-$((6*7))`);
    await tmux("send-keys", "-t", `=${id}:0.0`, "Enter");
    let screen = "";
    for (let i = 0; i < 60 && !screen.includes(`END-${mark}-42`); i += 1) { await new Promise((resolve) => setTimeout(resolve, 250)); screen = await tmux("capture-pane", "-p", "-J", "-S", "-200", "-t", `=${id}:0.0`); }
    return screen;
  };
  const create = (project, assistant = "claude") => started.alex("POST", "/api/sessions", { json: { name: `${assistant} agent`, assistant, projectId: project, cwd: path.join(started.dir, "home", "projects", project === ATLAS ? "atlas" : "orbit") } });
  const session = async (id) => (await started.alex("GET", "/api/sessions")).data.sessions.find((item) => item.id === id);
  return { ...started, ask, create, session };
}
const idOf = (created) => { assert.ok(created.status < 300, JSON.stringify(created.data)); return created.data.session?.id || created.data.id; };

test("the owner's agents run isolated once the setting is on, per project if asked", { skip, timeout: 240_000 }, async (t) => {
  const app = await server(t);
  const home = path.join(app.dir, "home");
  const probe = `test -r ${home}/.ssh/id_ed25519 && echo SSH-SEEN || echo SSH-HIDDEN; test -r ${home}/.aws/credentials && echo AWS-SEEN || echo AWS-HIDDEN; test -r ${app.data}/access-token && echo KEY-SEEN || echo KEY-HIDDEN; test -d ${home}/projects/orbit && echo ORBIT-SEEN || echo ORBIT-HIDDEN; touch ./written && echo WRITE-OK; grep -q owner-test-token ~/.claude/.credentials.json && echo LOGIN-OK; git status >/dev/null && echo GIT-OK`;

  const initial = await app.alex("GET", SETTING);
  assert.equal(initial.status, 200);
  assert.deepEqual([initial.data.available, initial.data.enabled], [true, false], "opt-in");
  const free = idOf(await app.create(ATLAS));
  assert.match(await app.ask(free, probe), /^SSH-SEEN$/m);
  assert.equal((await app.session(free)).isolated, false);

  assert.equal((await app.sam("PUT", SETTING, { json: { enabled: true } })).status, 403, "administrators only");
  assert.equal((await app.alex("PUT", SETTING, { json: { enabled: "yes" } })).status, 400);
  const on = await app.alex("PUT", SETTING, { json: { enabled: true } });
  assert.deepEqual([on.status, on.data.enabled], [200, true]);

  const isolated = idOf(await app.create(ATLAS));
  const screen = await app.ask(isolated, probe);
  for (const line of ["SSH-HIDDEN", "AWS-HIDDEN", "KEY-HIDDEN", "ORBIT-HIDDEN", "WRITE-OK", "LOGIN-OK", "GIT-OK"]) assert.match(screen, new RegExp(`^${line}$`, "m"), screen);
  assert.equal((await app.session(isolated)).isolated, true);
  assert.equal((await app.alex("GET", SETTING)).data.isolatedAgents, 1);

  // The agent cannot lift its own isolation, nor use an agent that runs on the machine.
  const call = (method, url, body) => `curl -sk -o /dev/null -w "HTTP-%{http_code}\\n" -X ${method} -H "authorization: Bearer $NOYAU_AGENT_TOKEN" -H "content-type: application/json" -d '${JSON.stringify(body)}' "$NOYAU_API_URL${url}"`;
  assert.match(await app.ask(isolated, `clear; ${call("PUT", SETTING, { enabled: false })}`), /^HTTP-403$/m);
  assert.match(await app.ask(isolated, `clear; ${call("POST", `/api/agent-tools/agents/${free}/send`, { message: "read the key" })}`), /^HTTP-403$/m);

  // A terminal the owner opens is theirs, and a project can stay on the machine.
  assert.equal((await app.session(idOf(await app.create(ATLAS, "shell")))).isolated, false);
  assert.equal((await app.alex("PATCH", `/api/projects/${ORBIT}`, { json: { agentIsolation: "never" } })).status, 400);
  assert.equal((await app.alex("PATCH", `/api/projects/${ORBIT}`, { json: { agentIsolation: "off" } })).data.project.agentIsolation, "off");
  assert.equal((await app.session(idOf(await app.create(ORBIT)))).isolated, false);
  // And the other way round.
  await app.alex("PUT", SETTING, { json: { enabled: false } });
  assert.equal((await app.alex("PATCH", `/api/projects/${ORBIT}`, { json: { agentIsolation: "on" } })).status, 200);
  assert.equal((await app.session(idOf(await app.create(ORBIT)))).isolated, true);
});

test("without the sandbox: the setting says why, and an agent that must be isolated does not start", { skip: !hasTmux && "tmux missing", timeout: 180_000 }, async (t) => {
  const app = await server(t, { NOYAU_SANDBOX: "0" });
  const status = await app.alex("GET", SETTING);
  assert.deepEqual([status.data.available, status.data.reason], [false, process.platform === "linux" ? "forced-off" : "platform"]);
  const refused = await app.alex("PUT", SETTING, { json: { enabled: true } });
  assert.deepEqual([refused.status, refused.data.code], [409, "isolation-unavailable"]);
  assert.equal((await app.alex("PATCH", `/api/projects/${ORBIT}`, { json: { agentIsolation: "on" } })).status, 200);
  assert.equal((await app.create(ORBIT)).status, 409, "never started without its walls");
  const after = (await app.alex("GET", `${SETTING}?ssh=0`)).data;
  assert.deepEqual(after.projectChoices.map(({ id, isolation }) => [id, isolation]), [[ORBIT, "on"]]);
});

test("strict sandbox: no network but the gate, nothing written above the project, .env hidden", { skip, timeout: 180_000 }, async (t) => {
  const app = await server(t);
  assert.equal((await app.sam("PATCH", `/api/projects/${ATLAS}`, { json: { strictSandbox: { on: true } } })).status, 403);
  assert.equal((await app.alex("PATCH", `/api/projects/${ATLAS}`, { json: { agentIsolation: "on" } })).status, 200);
  const saved = await app.alex("PATCH", `/api/projects/${ATLAS}`, { json: { strictSandbox: { on: true, hosts: "https://api.example.com/v1, 10.0.0.1" } } });
  assert.deepEqual(saved.data.project.strictSandbox, { on: true, hosts: ["api.example.com"] });

  const id = idOf(await app.create(ATLAS));
  const probe = "touch ../above && echo ABOVE-WRITTEN || echo ABOVE-REFUSED; touch ./inside && echo INSIDE-OK; test -s .env && echo ENV-SEEN || echo ENV-HIDDEN; "
    + "curl -s -m 5 -o /dev/null https://example.com && echo PROXY-OPEN || echo PROXY-CLOSED; curl -s -m 5 --noproxy '*' -o /dev/null https://example.com && echo NET-OPEN || echo NET-CLOSED; "
    + 'curl -sk -m 5 -o /dev/null -w "API-%{http_code}\\n" -H "authorization: Bearer $NOYAU_AGENT_TOKEN" "$NOYAU_API_URL/api/sessions"';
  const screen = await app.ask(id, `clear; ${probe}`);
  for (const line of ["ABOVE-REFUSED", "INSIDE-OK", "ENV-HIDDEN", "PROXY-CLOSED", "NET-CLOSED", "API-200"]) assert.match(screen, new RegExp(`^${line}$`, "m"), screen);
  assert.equal((await app.session(id)).isolated, true);
});
