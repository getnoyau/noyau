// SPDX-License-Identifier: AGPL-3.0-only
// Account isolation on a real server: agent tokens stay out of machine settings, shares never widen themselves.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { agentToken } from "./agent-tokens.js";
import { ATLAS, ORBIT, hasTmux, startServer } from "./test-support/real-server.js";

test("isolation between accounts and between people and agents", { skip: !hasTmux && "tmux missing", timeout: 120_000 }, async (t) => {
  const { master, data, dir, alex, sam, kim, anyone } = await startServer(t, {
    prepare: async ({ dir: root, data: folder }) => {
      const file = path.join(folder, "sessions.json");
      const sessions = JSON.parse(await fs.readFile(file, "utf8"));
      sessions["atlas-site"] = { profileId: "alex", projectId: ATLAS, name: "Atlas site", assistant: "claude", cwd: path.join(root, "site") };
      await fs.writeFile(file, JSON.stringify(sessions));
      await fs.mkdir(path.join(root, "site"), { recursive: true });
      await fs.writeFile(path.join(root, "site", "logo.png"), "png");
      await fs.writeFile(path.join(root, "home", "photo.png"), "png");
    },
  });
  const asAgent = anyone(agentToken(master, "alex-agent"));

  await t.test("an agent token never manages engine accounts, plugins, admin or the machine", async () => {
    for (const [method, url] of [["POST", "/api/claude-accounts"], ["POST", "/api/codex-accounts/x/sign-in"], ["PUT", "/api/auto-switch"], ["POST", "/api/system/ssh-key"], ["POST", "/api/system/power"], ["GET", "/api/admin/users"], ["POST", "/api/plugins/install"], ["PATCH", "/api/plugins/calendar/settings"], ["POST", "/api/sessions/atlas-agent/claude-account"], ["PUT", "/api/config"]]) {
      const reply = await asAgent(method, url, { json: {} });
      assert.equal(reply.status, 403, `${method} ${url}`);
      assert.equal(reply.data.code, "person-only", `${method} ${url}`);
    }
    assert.notEqual((await alex("GET", "/api/admin/users")).data?.code, "person-only", "the person keeps the admin pages");
    assert.equal((await asAgent("GET", "/api/automations")).status, 403);
  });

  await t.test("Claude Design runs only for its own caller, inside its own folder, with full access", async () => {
    const design = (call, body) => call("POST", "/api/agent-tools/claude-design", { json: { prompt: "logo", ...body } });
    assert.equal((await design(asAgent, { callerSessionId: "atlas-agent" })).status, 403, "an agent speaks for itself");
    assert.equal((await design(alex, { callerSessionId: "alex-agent", cwd: "/etc" })).status, 403, "no folder outside the agent's");
    assert.equal((await design(sam, {})).status, 403, "a member without full access");
  });

  await t.test("an agent token sees project notebooks only", async () => {
    const personal = (await alex("POST", "/api/notes", { json: { body: "Journal privé d'Alex" } })).data.note;
    const project = (await alex("POST", "/api/notes", { json: { projectId: ATLAS, body: "Atlas : plan" } })).data.note;
    const listed = (await asAgent("GET", "/api/notes")).data.notes.map((note) => note.id);
    assert.ok(listed.includes(project.id));
    assert.ok(!listed.includes(personal.id));
    assert.equal((await asAgent("GET", `/api/notes/${personal.id}`)).status, 404);
    assert.equal((await asAgent("DELETE", `/api/notes/${project.id}?purge=1`)).status, 403);
  });

  await t.test("only an administrator points an account's Todo file elsewhere", async () => {
    assert.equal((await sam("PATCH", "/api/profiles/sam", { json: { todoFile: `${data}/alex.md` } })).status, 403);
    const kept = await sam("PATCH", "/api/profiles/sam", { json: { todoFile: `${data}/sam.md`, name: "Sam" } });
    assert.equal(kept.status, 200, `the unchanged file still saves: ${JSON.stringify(kept.data)}`);
  });

  await t.test("tasks: project writes need write access, a writer never opens a task to everyone", async () => {
    const created = await alex("POST", "/api/todos", { json: { text: "Tâche Atlas", projectId: ATLAS, shared: false } });
    assert.equal(created.status, 201);
    const id = created.data.todo.id;
    const widened = await sam("PATCH", `/api/todos/${id}`, { json: { shared: true } });
    assert.equal(widened.status, 403, JSON.stringify(widened.data.todo || widened.data));
    assert.equal((await sam("PATCH", `/api/todos/${id}`, { json: { assignee: "all" } })).status, 403);
    assert.equal((await sam("PATCH", `/api/todos/${id}`, { json: { assignee: "kim" } })).status, 200, "kim already reads Atlas");
    assert.equal((await sam("PATCH", `/api/todos/${id}`, { json: { text: "Tâche Atlas (revue)" } })).status, 200);
    assert.equal((await alex("PATCH", `/api/todos/${id}`, { json: { shared: true } })).status, 200, "the owner shares it");

    assert.equal((await sam("POST", "/api/todos", { json: { text: "x", projectId: ORBIT } })).status, 404);
    assert.equal((await kim("POST", "/api/todos", { json: { text: "x", projectId: ATLAS } })).status, 403);
    assert.equal((await kim("POST", "/api/todos/folders", { json: { name: "Kim" } })).status, 201);
    const kimFolder = (await kim("GET", "/api/todos")).data.folders.find((folder) => folder.name.endsWith("Kim") && !folder.access);
    assert.ok(kimFolder, "kim owns a folder");
    assert.equal((await kim("POST", "/api/todos", { json: { text: "x", folderId: kimFolder.id, projectId: ATLAS } })).status, 403, "read-only project, even from one's own folder");
    assert.equal((await kim("POST", "/api/todos/folders", { json: { name: "Sous", parentId: kimFolder.id, projectId: ATLAS, emoji: "📁" } })).status, 403);
    const own = (await kim("POST", "/api/todos", { json: { text: "Kim seule", folderId: kimFolder.id } })).data.todo;
    assert.equal((await kim("PATCH", `/api/todos/${own.id}`, { json: { projectId: ATLAS } })).status, 403);
  });

  await t.test("hiding a column moves the caller's own tasks only", async () => {
    const alexTask = (await alex("POST", "/api/todos", { json: { text: "Revue Atlas", projectId: ATLAS, status: "review" } })).data.todo;
    assert.equal(alexTask.status, "review");
    assert.equal((await sam("PATCH", "/api/todos/columns/review", { json: { enabled: false } })).status, 200);
    const after = (await alex("GET", "/api/todos")).data.todos.find((item) => item.id === alexTask.id);
    assert.equal(after.status, "review", "Alex's task keeps its column");
  });

  await t.test("not-a-question choices stay with the person who made them", async () => {
    assert.equal((await alex("POST", "/api/agent/not-questions", { json: { question: "On continue demain ?" } })).status, 200);
    assert.ok((await alex("GET", "/api/agent/not-questions")).data.items.includes("On continue demain ?"));
    assert.deepEqual((await sam("GET", "/api/agent/not-questions")).data.items, []);
  });

  await t.test("a member sees process names, not other accounts' command lines", async () => {
    const snapshot = (await sam("GET", "/api/system/resources")).data;
    for (const proc of [...snapshot.topCpu, ...snapshot.topMemory, ...(snapshot.topSwap || [])]) assert.deepEqual([proc.command, proc.vmName ?? null], [proc.name, null]);
    for (const agent of snapshot.agents.filter((item) => item.kind === "external")) assert.equal(agent.command, null);
    for (const entry of snapshot.consumers.filter((item) => item.kind === "vm")) assert.equal(entry.name, null);
  });

  await t.test("an inter-agent message is signed by one of the sender's own agents", async () => {
    const send = (call, callerSessionId) => call("POST", "/api/agent-tools/agents/Atlas%20agent/send", { json: { message: "salut", callerSessionId } });
    assert.equal((await send(sam, "alex-agent")).status, 403, "another account's agent");
    assert.equal((await send(asAgent, "atlas-agent")).status, 403, "an agent token speaks for itself");
  });

  await t.test("a resource the caller sees but may not change answers 403; one they cannot see stays 404", async () => {
    const cases = [
      ["kim edits Atlas setup", kim, "PUT", `/api/projects/${ATLAS}/setup`, 403],
      ["sam edits Orbit setup", sam, "PUT", `/api/projects/${ORBIT}/setup`, 404],
      ["sam renames Atlas", sam, "PATCH", `/api/projects/${ATLAS}`, 403],
      ["sam renames Orbit", sam, "PATCH", `/api/projects/${ORBIT}`, 404],
      ["sam opens Atlas vault", sam, "GET", `/api/projects/${ATLAS}/vault/status`, 403],
      ["sam opens Orbit vault", sam, "GET", `/api/projects/${ORBIT}/vault/status`, 404],
      ["kim writes an Atlas skill", kim, "POST", `/api/skills/project:${ATLAS}/0`, 403, { name: "kim-skill" }],
      ["sam writes an Orbit skill", sam, "POST", `/api/skills/project:${ORBIT}/0`, 404, { name: "sam-skill" }],
      ["kim archives atlas-site", kim, "POST", "/api/sessions/atlas-site/archive", 403],
    ];
    const pinned = await kim("POST", "/api/sessions/atlas-site/thread", { json: { type: "pin" } });
    assert.equal(pinned.status, 200, `a reader pins for themselves: ${JSON.stringify(pinned.data)}`);
    assert.equal(pinned.data.thread?.favorite, true);
    assert.equal((await alex("GET", "/api/sessions")).data.sessions.find((session) => session.id === "atlas-site")?.favorite || false, false, "kim's pin stays kim's");
    cases.push(["kim settles atlas-site", kim, "POST", "/api/sessions/atlas-site/thread", 403, { type: "settle" }]);
    for (const [label, call, method, url, status, json = {}] of cases) {
      const reply = await call(method, url, { json });
      assert.equal(reply.status, status, `${label}: ${JSON.stringify(reply.data)}`);
    }
  });

  await t.test("project images come from the project's folders, never from an agent's broad folder", async () => {
    const image = (file) => kim("GET", `/api/projects/${ATLAS}/image-file?path=${encodeURIComponent(file)}`);
    assert.equal((await image(path.join(dir, "site", "logo.png"))).status, 200);
    assert.equal((await image(path.join(dir, "home", "photo.png"))).status, 403, "atlas-agent runs in the parent of home");
  });
});
