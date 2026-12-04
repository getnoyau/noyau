// SPDX-License-Identifier: AGPL-3.0-only
// Jira Cloud through the real server against a fake Jira (fictitious site, profiles and token).
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { agentToken } from "./agent-tokens.js";
import { ORBIT, startServer } from "./test-support/real-server.js";

const EMAIL = "alex@example.test";
const TOKEN = "jira-fake-token-0123456789";

// Minimal Jira Cloud REST v3: Basic auth, project search, JQL search, create, transitions, comments.
async function startJira(t) {
  const state = { issues: [], comments: [], next: 1, requests: [] };
  const statuses = {
    11: { name: "To Do", statusCategory: { key: "new" } },
    21: { name: "In Progress", statusCategory: { key: "indeterminate" } },
    31: { name: "In Review", statusCategory: { key: "indeterminate" } },
    41: { name: "Done", statusCategory: { key: "done" } },
  };
  const issue = (summary, statusId = 11, type = "Story") => {
    const value = { id: String(10000 + state.next), key: `PAY-${state.next}`, fields: { summary, status: statuses[statusId], issuetype: { name: type }, updated: new Date().toISOString() } };
    state.next += 1;
    state.issues.push(value);
    return value;
  };
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const json = body ? JSON.parse(body) : null;
    const send = (status, value) => { res.writeHead(status, { "content-type": "application/json" }); res.end(value === undefined ? "" : JSON.stringify(value)); };
    state.requests.push(`${req.method} ${req.url}`);
    if (req.headers.authorization !== `Basic ${Buffer.from(`${EMAIL}:${TOKEN}`).toString("base64")}`) return send(401, { errorMessages: ["Unauthorized"] });
    const url = new URL(req.url, "http://jira");
    const route = `${req.method} ${url.pathname.replace(/^\/rest\/api\/3/, "")}`;
    const found = (key) => state.issues.find((item) => item.key === key);
    let match;
    if (route === "GET /myself") return send(200, { accountId: "acc-1", displayName: "Alex Martin" });
    if (route === "GET /project/search") return send(200, { values: [{ key: "PAY", name: "Payments" }, { key: "OPS", name: "Ops" }].filter((item) => !url.searchParams.get("query") || item.key.includes(url.searchParams.get("query").toUpperCase())) });
    if (route === "POST /search/jql") return send(200, { issues: state.issues });
    if (route === "GET /issue/createmeta/PAY/issuetypes") return send(200, { issueTypes: [{ id: "1", name: "Bug" }, { id: "2", name: "Story" }, { id: "3", name: "Task" }, { id: "4", name: "Sub-task", subtask: true }] });
    if (route === "POST /issue") {
      const type = { 1: "Bug", 2: "Story", 3: "Task" }[json.fields.issuetype.id];
      const created = issue(json.fields.summary, 11, type);
      return send(201, { id: created.id, key: created.key });
    }
    if ((match = route.match(/^GET \/issue\/(PAY-\d+)\/transitions$/)) && found(match[1])) return send(200, { transitions: Object.entries(statuses).map(([id, to]) => ({ id, name: to.name, to })) });
    if ((match = route.match(/^POST \/issue\/(PAY-\d+)\/transitions$/)) && found(match[1])) { found(match[1]).fields.status = statuses[json.transition.id]; return send(204); }
    if ((match = route.match(/^POST \/issue\/(PAY-\d+)\/comment$/)) && found(match[1])) { state.comments.push({ key: match[1], text: json.body.content.map((p) => p.content?.[0]?.text || "").join("\n") }); return send(201, { id: "c1" }); }
    return send(404, { errorMessages: ["Not found"] });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { url: `http://127.0.0.1:${server.address().port}`, state, issue, statuses };
}

test("a project linked to Jira imports, creates and transitions its issues both ways", { timeout: 120_000 }, async (t) => {
  const jira = await startJira(t);
  const fix = jira.issue("Fix the refund", 21, "Bug");
  jira.issue("Already shipped", 41, "Story");
  const { alex, sam, anyone, master, data } = await startServer(t, { env: { NOYAU_GIT_ALLOW_PRIVATE_HOSTS: "1" } });
  const todos = async () => (await alex("GET", "/api/todos")).data.todos;

  // Agents and API tokens never use the Jira token.
  const apiToken = (await alex("POST", "/api/auth/api-tokens", { json: { name: "script", scope: "full", days: 30 } })).data.token;
  for (const caller of [anyone(agentToken(master, "alex-agent")), anyone(apiToken)]) {
    assert.equal((await caller("GET", "/api/jira")).status, 403);
    assert.equal((await caller("PUT", "/api/jira", { json: { baseUrl: jira.url, email: EMAIL, token: TOKEN } })).status, 403);
  }

  // A wrong token is refused; the right one is checked with /myself and never shown again.
  assert.equal((await alex("PUT", "/api/jira", { json: { baseUrl: jira.url, email: EMAIL, token: "wrong-token-123" } })).status, 400);
  const connected = await alex("PUT", "/api/jira", { json: { baseUrl: jira.url, email: EMAIL, token: TOKEN } });
  assert.equal(connected.status, 200, JSON.stringify(connected.data));
  assert.deepEqual([connected.data.account.displayName, connected.data.account.hint], ["Alex Martin", "••••6789"]);
  assert.ok(!JSON.stringify((await alex("GET", "/api/jira")).data).includes(TOKEN));
  assert.ok(!(await fs.readFile(path.join(data, "jira-accounts", "accounts.json"), "utf8")).includes(TOKEN), "token sealed at rest");
  assert.deepEqual((await alex("GET", "/api/jira/projects?q=pay")).data.projects, [{ key: "PAY", name: "Payments" }]);

  // Linking: only the owner, only an existing Jira project. Open issues come in, closed ones do not.
  assert.equal((await sam("PUT", `/api/jira/links/${ORBIT}`, { json: { projectKey: "PAY" } })).status, 404);
  assert.equal((await alex("PUT", `/api/jira/links/${ORBIT}`, { json: { projectKey: "NOPE" } })).status, 404);
  const linked = await alex("PUT", `/api/jira/links/${ORBIT}`, { json: { projectKey: "PAY" } });
  assert.equal(linked.status, 200, JSON.stringify(linked.data));
  assert.deepEqual([linked.data.project.taskMode, linked.data.project.taskBackend.projectKey, linked.data.sync.imported], ["tickets", "PAY", 1]);
  let list = await todos();
  const imported = list.find((todo) => todo.key === fix.key);
  assert.deepEqual([imported.text, imported.type, imported.projectId, imported.jira.url], ["Fix the refund", "bug", ORBIT, `${jira.url}/browse/PAY-1`]);
  assert.ok(!list.some((todo) => todo.text === "Already shipped"));

  // A task created in Noyau becomes a Jira issue and takes its key (no ORB-n key for a Jira project).
  const fresh = (await alex("POST", "/api/todos", { json: { text: "Add Apple Pay", projectId: ORBIT, type: "feature" } })).data.todo;
  assert.equal(fresh.key, undefined);
  let sync = (await alex("POST", `/api/jira/links/${ORBIT}/sync`)).data.sync;
  assert.equal(sync.created, 1);
  list = await todos();
  assert.equal(list.find((todo) => todo.id === fresh.id).key, "PAY-3");
  assert.equal(jira.state.issues.find((item) => item.key === "PAY-3").fields.issuetype.name, "Story");

  // Done in Noyau: Jira gets the transition. Moved in Jira: Noyau follows.
  await alex("PATCH", `/api/todos/${imported.id}`, { json: { status: "done" } });
  sync = (await alex("POST", `/api/jira/links/${ORBIT}/sync`)).data.sync;
  assert.equal(sync.pushed, 1, JSON.stringify(sync));
  assert.equal(fix.fields.status.name, "Done");
  jira.state.issues.find((item) => item.key === "PAY-3").fields.status = jira.statuses[41];
  sync = (await alex("POST", `/api/jira/links/${ORBIT}/sync`)).data.sync;
  assert.equal(sync.pulled, 1);
  assert.equal((await todos()).find((todo) => todo.id === fresh.id).status, "done");

  // Agents cannot set the Jira link on a task through PATCH.
  const patched = await alex("PATCH", `/api/todos/${fresh.id}`, { json: { jira: { key: "PAY-99" } } });
  assert.notEqual((await todos()).find((todo) => todo.id === fresh.id).jira.key, "PAY-99", JSON.stringify(patched.data));

  // Unlink keeps every task; disconnecting the site works and the token is gone.
  const unlinked = await alex("DELETE", `/api/jira/links/${ORBIT}`);
  assert.equal(unlinked.status, 200);
  assert.equal(unlinked.data.project.taskBackend, undefined);
  assert.equal((await todos()).filter((todo) => todo.projectId === ORBIT).length, 2);
  assert.equal((await alex("DELETE", "/api/jira")).status, 200);
  assert.equal((await alex("GET", "/api/jira")).data.account, null);
});
