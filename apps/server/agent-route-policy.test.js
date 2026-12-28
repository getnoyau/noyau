// SPDX-License-Identifier: AGPL-3.0-only
// S-6 / S-7: agent tokens are deny-by-default, auth writes are CSRF-checked, device logins are revocable, gh stays the owner's.
import assert from "node:assert/strict";
import test from "node:test";
import { agentToken } from "./agent-tokens.js";
import { AGENT_ROUTES, agentRouteAllowed } from "./agent-route-policy.js";
import { crossSiteWrite } from "./csrf.js";
import { ATLAS, startServer } from "./test-support/real-server.js";

const P = "project-x";
// Every route called by scripts/noyau-agent.mjs, noyau-file.mjs, noyau-todo.mjs, noyau-board.mjs, noyau-file-sort.mjs,
// noyau-knowledge.mjs, claude-design-tool.mjs, apps/server/agent-context.js and the hooks.
const SCRIPT_ROUTES = {
  "agent-context": [["GET", "/api/agent/self"], ["GET", "/api/profiles"], ["GET", "/api/projects"], ["GET", "/api/sessions"]],
  hooks: [["POST", "/api/hooks/notify"], ["POST", "/api/hooks/claude-statusline"]],
  "agent create": [["POST", "/api/agent-tools/agents/create"], ["POST", "/api/agent-tools/team"]],
  "agent list": [["GET", "/api/agent-tools/agents"]],
  "agent read": [["GET", "/api/agent-tools/agents/codex-1/context"]],
  "agent send": [["POST", "/api/agent-tools/agents/codex-1/send"]],
  "agent assign": [["POST", "/api/agent-tools/agents/codex-1/assign-project"]],
  "agent stop": [["POST", "/api/agent-tools/agents/codex-1/stop"]],
  "agent restart": [["POST", "/api/agent-tools/agents/codex-1/restart"]],
  "agent engine": [["POST", "/api/sessions/codex-1/migrate"]],
  "agent model": [["GET", "/api/agent-tools/models"], ["POST", "/api/sessions/codex-1/engine-options"]],
  "agent alias/rename": [["POST", "/api/agent-tools/agents/codex-1/aliases"], ["POST", "/api/agent-tools/agents/codex-1/name"]],
  "agent memory": [
    ["GET", "/api/agent-tools/agents/codex-1/memory"], ["PUT", "/api/agent-tools/agents/codex-1/memory"],
    ["GET", "/api/agent-tools/agents/codex-1/memory/notes"], ["POST", "/api/agent-tools/agents/codex-1/memory/notes"],
    ["DELETE", "/api/agent-tools/agents/codex-1/memory/notes/n1"], ["GET", "/api/agent-tools/agents/codex-1/memory/usage"],
    ["POST", "/api/agent-tools/agents/codex-1/memory/compact"], ["GET", "/api/agent-tools/agents/codex-1/memory/history"],
    ["POST", "/api/agent-tools/agents/codex-1/memory/history/h1/restore"],
    ["PUT", "/api/agent-tools/agents/codex-1/memory/work"], ["GET", "/api/agent-tools/agents/codex-1/memory/search"], ["GET", "/api/agent-tools/agents/codex-1/memory/items/ab12cd.3"],
    ["GET", "/api/agent-tools/agents/codex-1/memory/facts"], ["POST", "/api/agent-tools/agents/codex-1/memory/facts"],
    ["POST", "/api/agent-tools/agents/codex-1/memory/facts/f_1/confirm"], ["POST", "/api/agent-tools/agents/codex-1/memory/facts/f_1/archive"],
  ],
  "agent chrome": [["POST", "/api/agent-tools/chrome"]],
  "claude-design": [["POST", "/api/agent-tools/claude-design"]],
  vault: [["GET", "/api/vault/names"], ["POST", "/api/vault/requests"], ["POST", "/api/vault/inject"], ["POST", "/api/vault/secrets"]],
  "ai jobs": [["GET", "/api/ai/workers"], ["GET", "/api/ai/jobs"], ["POST", "/api/ai/jobs"], ["GET", "/api/ai/jobs/j1"], ["POST", "/api/ai/jobs/j1/cancel"], ["GET", "/api/ai/jobs/j1/outputs/out.png"]],
  "access setup": [["GET", "/api/agent/access-setups"], ["POST", "/api/agent/access-setups/acs-1/check"], ["POST", "/api/agent/access-setups/acs-1/fail"]],
  playbook: [["GET", "/api/agent/playbooks"], ["POST", "/api/agent/playbooks/r1/steps/s1"], ["POST", "/api/agent/playbooks/r1/questions"], ["GET", "/api/agent/playbooks/r1/questions/q1"], ["POST", "/api/agent/playbooks/r1/access/youtube/connect"], ["GET", "/api/agent/reviews"], ["POST", "/api/agent/reviews"], ["POST", "/api/agent/reviews/rv1/applied"]],
  "file put": [["POST", `/api/projects/${P}/files`], ["POST", `/api/projects/${P}/files/folders`]],
  "file get": [["GET", `/api/projects/${P}/files/report.pdf`], ["HEAD", `/api/projects/${P}/files/report.pdf`]],
  "file list": [["GET", `/api/projects/${P}/files`]],
  "file delete": [["DELETE", `/api/projects/${P}/files/report.pdf`]],
  "file sort": [["GET", `/api/projects/${P}/files/sort`], ["POST", `/api/projects/${P}/files/sort`], ["GET", `/api/projects/${P}/files/sort/scan`], ["POST", `/api/projects/${P}/files/sort/trash`], ["POST", `/api/projects/${P}/files/sort/keep`], ["POST", `/api/projects/${P}/files/sort/finish`]],
  todo: [["GET", "/api/todos"], ["POST", "/api/todos"], ["POST", "/api/todos/triage"], ["PATCH", "/api/todos/t1"], ["POST", "/api/todos/t1/comments"]],
  notes: [["GET", "/api/notes"], ["POST", "/api/notes"], ["GET", "/api/notes/n1"], ["PATCH", "/api/notes/n1"]],
  knowledge: [["GET", "/api/modules"], ["GET", "/api/modules/m1/knowledge"], ["GET", "/api/modules/m1/knowledge/search"], ["GET", "/api/modules/m1/knowledge/content"], ["GET", "/api/modules/m1/knowledge/pages"]],
  browser: [
    ["GET", "/api/sessions/a1/browser"], ["DELETE", "/api/sessions/a1/browser"], ["POST", "/api/sessions/a1/browser/open"], ["POST", "/api/sessions/a1/browser/action"],
    ["POST", "/api/sessions/a1/browser/viewport"], ["GET", "/api/sessions/a1/browser/read"], ["GET", "/api/sessions/a1/browser/screenshot"], ["GET", "/api/sessions/a1/browser/annotations"],
    ["POST", "/api/sessions/a1/browser/recordings"], ["POST", "/api/sessions/a1/browser/recordings/stop"], ["GET", "/api/sessions/a1/browser/recordings"], ["GET", "/api/sessions/a1/browser/recordings/rec-1"], ["POST", "/api/sessions/a1/browser/save-secret"],
  ],
  "agent plugins": [
    ["GET", "/api/agent/plugins"], ["POST", "/api/agent/plugins/social/install"], ["POST", "/api/agent/plugins/social/update"], ["POST", "/api/agent/plugins/social/enable"],
    ["POST", "/api/agent/plugins/social/disable"], ["POST", "/api/agent/plugins/social/connect"], ["GET", "/api/agent/plugin-connections/pcon-1"],
  ],
  board: [
    ["GET", `/api/projects/${P}/tracking`], ["GET", `/api/projects/${P}/tracking/b1`], ["PUT", `/api/projects/${P}/tracking/b1`],
    ["PUT", `/api/projects/${P}/tracking/b1/kpis`],
    ["POST", `/api/projects/${P}/tracking/b1/reports`], ["DELETE", `/api/projects/${P}/tracking/b1/reports/r1`],
    ["GET", `/api/projects/${P}/tracking/b1/files/chart.png`],
    ["PUT", `/api/projects/${P}/tracking/b1/features`], ["DELETE", `/api/projects/${P}/tracking/b1/features/f1`],
  ],
};

const REFUSED = {
  "constraint requests": [["GET", "/api/memory-requests"], ["POST", "/api/memory-requests/codex-1/f_1"]],
  admin: [["GET", "/api/admin/users"], ["POST", "/api/profiles"], ["PATCH", "/api/profiles/alex"], ["POST", "/api/profiles/sam/password"], ["GET", "/api/auth/api-tokens"], ["POST", "/api/auth/api-tokens"], ["GET", "/api/auth/sessions"]],
  ssh: [["GET", "/api/system/ssh-key"], ["POST", "/api/system/ssh-key"], ["GET", "/api/ssh/hosts"]],
  plugins: [["GET", "/api/plugins"], ["POST", "/api/plugins/install"]],
  "plugin setting and approvals": [
    ["GET", "/api/plugins/agent-access"], ["PUT", "/api/plugins/agent-access"], ["GET", "/api/plugins/updates"], ["PUT", "/api/plugins/updates"], ["GET", "/api/plugin-connections"], ["POST", "/api/plugin-connections/pcon-1/allow"], ["POST", "/api/plugin-connections/pcon-1/refuse"],
    ["POST", "/api/agent/plugin-connections/pcon-1"], ["POST", "/api/agent/plugin-connections/pcon-1/allow"],
  ],
  "plugin administration": [
    ["POST", "/api/plugins/install/preview"], ["POST", "/api/plugins/install/confirm"], ["PATCH", "/api/plugins/social"], ["DELETE", "/api/plugins/social"], ["PUT", "/api/plugins/social/settings"],
    ["DELETE", "/api/agent/plugins/social"], ["POST", "/api/agent/plugins/social/uninstall"], ["PUT", "/api/agent/plugins/agent-access"],
  ],
  // Publishing, scheduling and cancelling posts go through these.
  "plugin pages": [
    ["GET", "/api/plugins/social/routes/posts"], ["POST", "/api/plugins/social/routes/posts"], ["PUT", "/api/plugins/social/routes/connections/zernio"], ["DELETE", "/api/plugins/social/routes/posts/p1"],
    ["POST", "/api/plugins/social/actions/publish"], ["GET", "/api/plugins/social/views/home"], ["POST", "/api/plugins/social/offline/posts"], ["POST", "/api/plugins/social/files"],
    ["POST", "/api/agent/plugins/social/routes/posts"], ["POST", "/api/agent/plugins/social/actions/publish"],
  ],
  automations: [["GET", "/api/automations"], ["POST", "/api/automations"], ["DELETE", "/api/automations/a1"]],
  exposure: [["GET", "/api/config/exposure"], ["PUT", "/api/config/exposure"], ["POST", "/api/exposure"], ["PATCH", "/api/config"]],
  grants: [["POST", `/api/projects/${P}/files/report.pdf/grant`], ["GET", `/api/projects/${P}/files/grant`], ["POST", `/api/projects/${P}/files/grant`], ["DELETE", `/api/projects/${P}/files/grant`]],
  "other writes": [["POST", `/api/projects/${P}/files/report.pdf`], ["PATCH", `/api/projects/${P}`], ["DELETE", `/api/sessions/alex-agent`], ["POST", "/api/sessions/alex-agent/changes/pr"], ["GET", "/api/vault/secrets"], ["POST", "/api/vault/names"]],
  "module tracker deletes and installs": [["DELETE", "/api/modules/m1/tracker/items/i1"], ["POST", "/api/modules/m1/install"], ["DELETE", "/api/modules/m1"], ["PATCH", "/api/modules/m1/environment"]],
  "playbook founder side": [["POST", `/api/projects/${P}/reviews/rv1/decision`], ["PATCH", `/api/projects/${P}/reviews/rv1`], ["POST", `/api/projects/${P}/reviews/rv1/comments`], ["POST", "/api/agent/reviews/rv1/decision"], ["POST", `/api/projects/${P}/playbooks/r1/access/gh`], ["POST", `/api/projects/${P}/playbooks/r1/questions/q1/answer`], ["POST", `/api/projects/${P}/tracking/b1/spec/decision`], ["POST", `/api/projects/${P}/tracking/b1/features/f1/close`]],
  "browser user side": [["POST", "/api/sessions/a1/browser/control"], ["POST", "/api/sessions/a1/browser/annotations"], ["GET", "/api/sessions/a1/browser/stream"]],
  "routing tricks": [["GET", "/api/agent/self/"], ["GET", "/API/profiles"], ["GET", "/api/agent-tools/agents/x/../../../system/ssh-key"]],
};

test("agent route policy: agents fill module trackers (image post ideas) and their images", () => {
  for (const [method, url] of [["GET", "/api/modules/m1/tracker"], ["POST", "/api/modules/m1/tracker/items"], ["PATCH", "/api/modules/m1/tracker/items/i1"], ["PUT", "/api/modules/m1/tracker/order"], ["PUT", "/api/modules/m1/tracker/tags/theme"], ["GET", "/api/modules/m1/tracker/items/i1/image/visual"], ["POST", "/api/modules/m1/tracker/items/i1/image/visual"]]) assert.ok(agentRouteAllowed(method, url), `${method} ${url}`);
});

test("agent route policy: an agent reads the avatar and banner of its run's form, and nothing else under images", () => {
  for (const kind of ["avatar", "banner"]) assert.ok(agentRouteAllowed("GET", `/api/agent/playbooks/pbr-1/images/${kind}`), kind);
  for (const [method, url] of [["GET", "/api/agent/playbooks/pbr-1/images/other"], ["POST", "/api/agent/playbooks/pbr-1/images/avatar"]]) assert.equal(agentRouteAllowed(method, url), false, `${method} ${url}`);
});

test("agent route policy: every route the agent scripts and hooks call is allowed", () => {
  for (const [command, routes] of Object.entries(SCRIPT_ROUTES)) {
    for (const [method, url] of routes) assert.ok(agentRouteAllowed(method, url), `${command}: ${method} ${url}`);
  }
  assert.ok(AGENT_ROUTES.every((entry) => entry.pattern.source.startsWith("^") && entry.pattern.source.endsWith("$")), "rules are anchored");
});

test("agent route policy: admin, SSH, plugins, automations, exposure and grant routes are refused", () => {
  for (const [area, routes] of Object.entries(REFUSED)) {
    for (const [method, url] of routes) assert.equal(agentRouteAllowed(method, url), false, `${area}: ${method} ${url}`);
  }
});

test("crossSiteWrite: native origins match exactly, a localhost page on another port does not pass as the app", () => {
  const req = (headers) => ({ protocol: "https", headers: { host: "noyau.example:4242", ...headers } });
  assert.equal(crossSiteWrite(req({ origin: "capacitor://localhost" })), false, "iOS app");
  assert.equal(crossSiteWrite(req({ origin: "https://localhost" })), false, "Android app");
  assert.equal(crossSiteWrite(req({ origin: "https://noyau.example:4242", "sec-fetch-site": "same-origin" })), false, "web UI and Electron");
  assert.equal(crossSiteWrite(req({})), false, "curl and scripts send no Origin");
  assert.equal(crossSiteWrite(req({ origin: "http://localhost" })), true, "plain http localhost is not the app");
  assert.equal(crossSiteWrite(req({ origin: "capacitor://localhost.evil" })), true);
  assert.equal(crossSiteWrite(req({ origin: "https://localhost:8080" })), true, "a port makes it another origin");
  assert.equal(crossSiteWrite(req({ origin: "https://evil.example", "sec-fetch-site": "cross-site" })), true);
  const local = (headers) => ({ protocol: "https", headers: { host: "localhost:4242", ...headers } });
  assert.equal(crossSiteWrite(local({ origin: "https://localhost", "sec-fetch-site": "same-site" })), true, "a page on https://localhost:443 is same-site, not the app");
  assert.equal(crossSiteWrite(local({ origin: "https://localhost" })), true, "the app never talks to a server named localhost");
  assert.equal(crossSiteWrite(local({ origin: "https://localhost:4242", "sec-fetch-site": "same-origin" })), false);
});

test("S-6 / S-7 on a real server", { timeout: 120_000 }, async (t) => {
  const { master, alex, sam, anyone } = await startServer(t);
  const agent = anyone(agentToken(master, "alex-agent"));

  await t.test("an agent token is refused outside its policy, with the person-only code", async () => {
    for (const [method, url] of [["GET", "/api/automations"], ["GET", "/api/system/ssh-key"], ["GET", "/api/plugins"], ["POST", `/api/projects/${ATLAS}/files/a.txt/grant`], ["GET", "/api/auth/api-tokens"], ["GET", "/api/auth/sessions"]]) {
      const res = await agent(method, url, method === "GET" ? {} : { json: {} });
      assert.equal(res.status, 403, `${method} ${url}`);
      assert.equal(res.data?.code, "person-only", `${method} ${url}`);
    }
    assert.equal((await agent("GET", "/api/agent/self")).status, 200, "its own context still works");
    assert.equal((await agent("GET", `/api/projects/${ATLAS}/files`)).status, 200, "noyau-file list still works");
  });

  await t.test("the plugin setting and the approval card: a signed-in person only, never an agent nor the machine key", async () => {
    assert.equal((await alex("POST", "/api/profiles/alex/password", { json: { password: "motdepasse-test-1" } })).status, 200);
    const person = anyone((await anyone("")("POST", "/api/auth", { json: { profileId: "alex", password: "motdepasse-test-1" } })).data.token);
    const routes = [["GET", "/api/plugins/agent-access"], ["PUT", "/api/plugins/agent-access", { enabled: true }], ["GET", "/api/plugins/updates"], ["PUT", "/api/plugins/updates", { automatic: true }], ["GET", "/api/plugin-connections"], ["POST", "/api/plugin-connections/pcon-1/allow", {}], ["POST", "/api/plugin-connections/pcon-1/refuse", {}]];
    for (const [method, url, json] of routes) {
      for (const [who, call, headers] of [["agent token", agent, {}], ["machine key", alex, {}], ["named agent", person, { "x-noyau-caller": "alex-agent" }]]) {
        const res = await call(method, url, { json, headers });
        assert.deepEqual([res.status, res.data?.code], [403, "person-only"], `${who}: ${method} ${url}`);
      }
    }
    assert.deepEqual((await person("GET", "/api/plugins/agent-access")).data, { enabled: false }, "off by default, and still off");
    const off = await agent("GET", "/api/agent/plugins");
    assert.deepEqual([off.status, off.data.code], [403, "agent-plugins-off"]);
    assert.equal((await sam("PUT", "/api/plugins/agent-access", { json: { enabled: true } })).data.code, "admin-only");
    assert.deepEqual((await person("PUT", "/api/plugins/agent-access", { json: { enabled: true } })).data, { enabled: true });
    for (const method of ["GET", "PUT"]) assert.equal((await sam(method, "/api/plugins/updates", method === "GET" ? {} : { json: { automatic: true } })).data.code, "admin-only", `a member: ${method} updates`);
    assert.equal((await agent("GET", "/api/agent/plugins")).status, 200);
    assert.equal((await alex("GET", "/api/agent/plugins")).data.code, "agent-only", "the machine key names no agent");
    assert.equal((await person("POST", "/api/agent/plugins/social/connect", { json: {} })).data.code, "agent-only");
  });

  await t.test("an agent token cannot be swapped for its owner's login token", async () => {
    const res = await agent("GET", "/api/auth/session");
    assert.equal(res.data?.token ?? null, null);
    assert.equal((await alex("GET", "/api/auth/session")).data.authenticated, true, "a person still gets the session");
  });

  await t.test("auth and logout writes from another site are refused; the app and scripts still log in", async () => {
    const evil = { origin: "https://evil.example", "sec-fetch-site": "cross-site" };
    for (const url of ["/api/auth", "/api/logout", "/api/auth/biometric/session", "/api/auth/passkey/options"]) {
      const res = await anyone("")("POST", url, { json: { profileId: "sam", password: "motdepasse-test-1" }, headers: evil });
      assert.equal(res.status, 403, url);
      assert.equal(res.data?.code, "cross-site", url);
    }
    const login = await anyone("")("POST", "/api/auth", { json: { profileId: "sam", password: "motdepasse-test-1" } });
    assert.ok(login.data?.token, "a script login without Origin still works");
  });

  await t.test("a biometric login is a revocable device session", async () => {
    const device = await sam("POST", "/api/auth/biometric/devices", { json: { platform: "ios", name: "iPhone test", password: "motdepasse-test-1" } });
    assert.equal(device.status, 201);
    const login = await anyone("")("POST", "/api/auth/biometric/session", { json: { id: device.data.id, token: device.data.token }, headers: { origin: "capacitor://localhost", "user-agent": "NoyauApp iPhone" } });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    const phone = anyone(login.data.token);
    assert.equal((await phone("GET", "/api/profiles")).status, 200);
    const listed = (await sam("GET", "/api/auth/sessions")).data.sessions.find((item) => item.method === "biometric");
    assert.ok(listed, "the device appears in the session list");
    assert.equal((await sam("DELETE", `/api/auth/sessions/${listed.id}`)).status, 200);
    assert.equal((await phone("GET", "/api/profiles")).status, 401, "revoking the session signs the device out");
  });

  await t.test("a member on a shared thread cannot use the machine's GitHub login", async () => {
    const pr = await sam("POST", "/api/sessions/atlas-agent/changes/pr", { json: {} });
    assert.equal(pr.status, 403);
    assert.equal(pr.data?.code, "host-github");
    assert.equal((await sam("POST", "/api/sessions/atlas-agent/changes/merge", { json: {} })).status, 403, "merge with push");
    assert.equal((await sam("POST", "/api/sessions/atlas-agent/git/prs/1/merge", { json: {} })).status, 403);
    assert.equal((await sam("GET", "/api/sessions/atlas-agent/git/prs")).status, 403);
    assert.equal((await sam("POST", "/api/sessions/atlas-agent/git/links", { json: { number: 1 } })).status, 403);
    assert.equal((await sam("POST", "/api/sessions/atlas-agent/git/ship", { json: { message: "x", push: true } })).status, 403);
    const github = await sam("GET", "/api/sessions/atlas-agent/git/github");
    assert.equal(github.status, 200);
    assert.deepEqual(github.data, { installed: false, authenticated: false, restricted: true });
    assert.notEqual((await alex("GET", "/api/sessions/atlas-agent/git/github")).data?.restricted, true, "the admin keeps GitHub");
  });
});
