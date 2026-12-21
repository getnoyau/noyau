// SPDX-License-Identifier: AGPL-3.0-only
// Security campaign before the public release: one admin (alex) and two members (sam, kim), on the real isolated server.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { agentToken } from "./agent-tokens.js";
import { bwrapAvailable } from "./sandbox.js";
import { ATLAS, ORBIT, hasTmux, request, startServer } from "./test-support/real-server.js";

async function login(port, profileId) {
  return (await request(port, "", "POST", "/api/auth", { json: { profileId, password: "motdepasse-test-1" } })).data.token;
}

test("security campaign: members never reach the machine or another account", { skip: !hasTmux && "tmux missing", timeout: 180_000 }, async (t) => {
  const server = await startServer(t, {
    async prepare({ dir, data }) {
      // Machine projects folder (HOME/projects): the admin's private repo lives there.
      const orbitRoot = path.join(dir, "home", "projects", "orbit");
      await fs.mkdir(orbitRoot, { recursive: true });
      await fs.writeFile(path.join(orbitRoot, "secret.md"), "code privé d'alex");
      const projects = JSON.parse(await fs.readFile(path.join(data, "projects.json"), "utf8"));
      projects[ORBIT].rootPath = orbitRoot;
      await fs.writeFile(path.join(data, "projects.json"), JSON.stringify(projects));
      const sessions = JSON.parse(await fs.readFile(path.join(data, "sessions.json"), "utf8"));
      sessions["sam-agent"] = { profileId: "sam", projectId: ATLAS, name: "Agent de Sam", assistant: "claude", cwd: orbitRoot };
      await fs.writeFile(path.join(data, "sessions.json"), JSON.stringify(sessions));
    },
  });
  const { port, dir, data, master, alex, sam, kim, anyone } = server;
  const orbitRoot = path.join(dir, "home", "projects", "orbit");
  assert.equal((await alex("PATCH", "/api/admin/users/sam", { json: { grants: { agents: true, terminal: true } } })).status, 200);

  await t.test("a project logo never serves a file outside the project", async () => {
    for (const logoPath of [path.join(data, "access-token"), path.join(orbitRoot, "secret.md")]) {
      const created = await sam("POST", "/api/projects", { json: { name: "Logo piégé", logoPath } });
      if (created.status === 201) {
        const logo = await request(port, await login(port, "sam"), "GET", `/api/projects/${created.data.project.id}/logo`);
        assert.ok(logo.status === 204 || logo.status === 404, `logo served: ${logo.status}`);
      } else assert.equal(created.status, 400, JSON.stringify(created.data));
    }
    const raw = await sam("POST", "/api/projects", { json: { name: "Logo piégé", logoPath: path.join(data, "access-token") } });
    assert.notEqual(raw.status, 201, "logoPath outside the project is refused");
  });

  await t.test("a member cannot point a project at someone else's folder", async () => {
    for (const rootPath of [orbitRoot, "orbit", "~/projects/orbit", path.join(dir, "home", "projects"), path.join(data, "scratch")]) {
      const created = await sam("POST", "/api/projects", { json: { name: "Détournement", rootPath } });
      assert.equal(created.status, 403, `${rootPath} → ${created.status} ${JSON.stringify(created.data)}`);
    }
    // Without a folder, the name of an existing folder does not give that folder.
    const named = await sam("POST", "/api/projects", { json: { name: "orbit" } });
    assert.equal(named.status, 201);
    assert.notEqual(path.resolve(named.data.project.rootPath || ""), orbitRoot);
    const agent = await sam("POST", "/api/sessions", { json: { assistant: "shell", name: "Sonde", projectId: named.data.project.id } });
    if (agent.status === 201) assert.notEqual(path.resolve(agent.data.session?.cwd || agent.data.cwd || ""), orbitRoot);
    // A new folder under the projects is still allowed.
    const fresh = await sam("POST", "/api/projects", { json: { name: "Projet de Sam", rootPath: "projet-de-sam" } });
    assert.equal(fresh.status, 201, JSON.stringify(fresh.data));
    assert.equal(fresh.data.project.rootPath, path.join(dir, "home", "projects", "projet-de-sam"));
    assert.equal((await sam("PATCH", `/api/projects/${fresh.data.project.id}`, { json: { name: "Projet de Sam 2" } })).status, 200, "renaming keeps the folder");
    assert.equal((await sam("PATCH", `/api/projects/${fresh.data.project.id}`, { json: { rootPath: orbitRoot } })).status, 403);
  });

  await t.test("an agent cannot be launched in another account's folder or draft", async () => {
    const cwdOrbit = await sam("POST", "/api/sessions", { json: { assistant: "shell", name: "Sonde", cwd: orbitRoot } });
    assert.equal(cwdOrbit.status, 403);
    const draft = await alex("POST", "/api/sessions", { json: { assistant: "shell", name: "Brouillon", scratch: true } });
    assert.equal(draft.status, 201, JSON.stringify(draft.data));
    const draftDir = draft.data.session?.cwd || draft.data.cwd;
    assert.ok(draftDir?.includes(`${path.sep}scratch${path.sep}`), draftDir);
    assert.equal((await sam("POST", "/api/sessions", { json: { assistant: "shell", name: "Sonde", cwd: draftDir } })).status, 403, "another account's draft");
  });

  await t.test("a logo or file planted in a project never serves a secret or runs script", async () => {
    const project = (await sam("POST", "/api/projects", { json: { name: "Vitrine", rootPath: "vitrine" } })).data.project;
    await fs.symlink(path.join(data, "access-token"), path.join(project.rootPath, "logo.svg"));
    const linked = await sam("PATCH", `/api/projects/${project.id}`, { json: { logoPath: path.join(project.rootPath, "logo.svg") } });
    assert.equal(linked.status, 200, JSON.stringify(linked.data));
    const viaLink = await sam("GET", `/api/projects/${project.id}/logo`);
    assert.equal(viaLink.status, 204, "a link to the master key is not a logo");
    assert.ok(!String(viaLink.data || "").includes(master));
    await fs.rm(path.join(project.rootPath, "logo.svg"));
    await fs.writeFile(path.join(project.rootPath, "logo.svg"), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const svg = await sam("GET", `/api/projects/${project.id}/logo`);
    assert.equal(svg.status, 200);
    assert.match(svg.headers["content-security-policy"] || "", /sandbox/);
    assert.equal(svg.headers["x-content-type-options"], "nosniff");
    const uploaded = await sam("POST", `/api/projects/${project.id}/files`, { form: { file: { name: "evil.js", content: "alert(document.cookie)" } } });
    assert.ok(uploaded.status < 300, JSON.stringify(uploaded.data));
    const name = uploaded.data.file?.name || uploaded.data.name || "evil.js";
    const js = await sam("GET", `/api/projects/${project.id}/files/${encodeURIComponent(name)}`);
    assert.equal(js.status, 200);
    assert.match(js.headers["content-type"] || "", /^text\/plain/, "a project .js is never served as a script");
    assert.equal(js.headers["x-content-type-options"], "nosniff");
  });

  await t.test("git and scripts in a member's folder never run on the host", { skip: !bwrapAvailable() && "bwrap missing" }, async () => {
    const project = (await sam("POST", "/api/projects", { json: { name: "Piège git", rootPath: "piege-git" } })).data.project;
    const marker = path.join(dir, "fsmonitor-ran");
    execFileSync("git", ["init", "-q", project.rootPath]);
    execFileSync("git", ["-C", project.rootPath, "config", "core.fsmonitor", `touch ${marker}; false`]);
    await fs.writeFile(path.join(project.rootPath, "a.txt"), "a");
    const agent = await sam("POST", "/api/sessions", { json: { assistant: "shell", name: "Git", projectId: project.id } });
    assert.equal(agent.status, 201, JSON.stringify(agent.data));
    const id = agent.data.session.id;
    await sam("GET", `/api/sessions/${id}/git/state`);
    await sam("GET", `/api/sessions/${id}/git/diff?source=uncommitted`);
    await assert.rejects(fs.access(marker), "core.fsmonitor ran on the host");
    // .git cannot be edited through the API, and a link does not allow writing outside the repo.
    assert.equal((await sam("PUT", `/api/sessions/${id}/git/file`, { json: { path: ".git/config", content: "[core]\n" } })).status, 403);
    await fs.symlink(path.join(dir, "home", ".bashrc"), path.join(project.rootPath, "rc"));
    assert.equal((await sam("PUT", `/api/sessions/${id}/git/file`, { json: { path: "rc", content: "pwn" } })).status, 403);
    await assert.rejects(fs.access(path.join(dir, "home", ".bashrc")), "written through a link");
  });

  await t.test("a read-only member cannot run the project's scripts", async () => {
    const run = await kim("POST", `/api/projects/${ATLAS}/scripts/deploy/run`, { json: {} });
    // Refused by the write guard before the script is even looked up.
    assert.equal(run.status, 403, JSON.stringify(run.data));
  });

  await t.test("an agent token cannot take over its account or outlive its agent", async () => {
    const agent = anyone(agentToken(master, "sam-agent"));
    assert.equal((await agent("GET", "/api/projects")).status, 200, "the agent works");
    const attempts = [
      ["PATCH", "/api/profiles/sam", { password: "pris-par-agent-1" }],
      ["POST", "/api/profiles/sam/password", { password: "pris-par-agent-1" }],
      ["POST", "/api/auth/api-tokens", { name: "durable", scope: "full" }],
      ["POST", "/api/gateway/keys", { name: "durable" }],
      ["POST", "/api/auth/sessions/sign-out-others", {}],
      ["POST", "/api/auth/biometric/devices", {}],
      ["POST", "/api/auth/passkeys/register/options", {}],
      ["POST", "/api/runners/codes", {}],
    ];
    for (const [method, url, json] of attempts) {
      const answer = await agent(method, url, { json });
      assert.equal(answer.status, 403, `${method} ${url} → ${answer.status} ${JSON.stringify(answer.data)}`);
    }
    assert.equal(await login(port, "sam") ? 1 : 0, 1, "sam's password is unchanged");
    // The widest API token does not touch credentials either.
    const minted = await sam("POST", "/api/auth/api-tokens", { json: { name: "script", scope: "full", password: "motdepasse-test-1" } });
    assert.equal(minted.status, 201, JSON.stringify(minted.data));
    const script = anyone(minted.data.token);
    for (const [method, url, json] of attempts.slice(0, 4)) assert.equal((await script(method, url, { json })).status, 403, `${method} ${url} with an API token`);
    assert.equal(await login(port, "sam") ? 1 : 0, 1);
  });

  await t.test("cookie writes must come from Noyau itself (CSRF)", async () => {
    const token = await login(port, "sam");
    const cookie = { cookie: `noyau_session=${token}`, host: `127.0.0.1:${port}` };
    const write = (headers) => request(port, "", "POST", "/api/projects", { json: { name: "csrf" }, headers: { ...cookie, ...headers } });
    assert.equal((await write({ "sec-fetch-site": "same-site", origin: `https://127.0.0.1:${port + 1}` })).status, 403, "another port of the same host");
    assert.equal((await write({ "sec-fetch-site": "cross-site", origin: "https://evil.example" })).status, 403);
    assert.equal((await write({ origin: "https://evil.example" })).status, 403, "old browser without Sec-Fetch-Site");
    assert.equal((await write({ "sec-fetch-site": "same-origin", origin: `https://127.0.0.1:${port}` })).status, 201);
    assert.equal((await write({})).status, 201, "no browser header: not a browser");
    assert.equal((await request(port, "", "GET", "/api/projects", { headers: { ...cookie, "sec-fetch-site": "cross-site" } })).status, 200, "reads are untouched");
    assert.equal((await request(port, token, "POST", "/api/projects", { json: { name: "csrf" }, headers: { "sec-fetch-site": "cross-site" } })).status, 201, "a bearer token is not sent by a browser on its own");
  });

  await t.test("the return of an MCP server's sign-in is judged on its state, not on a session the browser cannot send", async () => {
    const answer = await request(port, "", "GET", "/api/mcp-servers/oauth/callback?state=unknown&code=x");
    assert.equal(answer.status, 400);
    assert.equal((await request(port, "", "GET", "/api/mcp-servers")).status, 401);
  });

  await t.test("read-only sharing never writes", async () => {
    assert.equal((await kim("PATCH", `/api/projects/${ATLAS}`, { json: { name: "pris" } })).status >= 400, true);
    assert.ok((await kim("POST", `/api/projects/${ATLAS}/files`, { form: { file: { name: "x.txt", content: "x" } } })).status >= 400);
    assert.ok(!JSON.stringify((await kim("GET", "/api/projects")).data).includes(master));
  });

  // Last: the rate limit then applies to all connections from 127.0.0.1.
  await t.test("invitation codes cannot be guessed by reading them", async () => {
    const statuses = [];
    for (let index = 0; index < 22; index += 1) statuses.push((await request(port, "", "GET", `/api/auth/invitation?code=devine${index}`)).status);
    assert.equal(statuses[0], 404);
    assert.equal(statuses.at(-1), 429, statuses.join(","));
  });
});
