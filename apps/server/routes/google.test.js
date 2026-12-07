// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { googleCallback, googleRoutes } from "./google.js";
import { agentRouteAllowed } from "../agent-route-policy.js";
import { apiTokenAllows } from "../api-tokens.js";

// Who is calling is decided by the auth layer; here a header stands in for it.
const CALLERS = {
  alex: { profile: { id: "alex" } },
  sam: { profile: { id: "sam" } },
  "alex-agent": { profile: { id: "alex" }, agentSessionId: "agent-alex" },
  "mcp-token": { profile: { id: "alex" }, apiTokenId: "t1", apiTokenName: "Laptop" },
  master: { profile: { id: "alex" }, masterAuthenticated: true },
};
const SESSIONS = { "agent-alex": { name: "Writer", profileId: "alex" }, "agent-sam": { name: "Sam's agent", profileId: "sam" } };

async function server(t) {
  const calls = [];
  const connect = {
    status: (profileId) => ({ configured: true, account: profileId === "alex" || profileId === "sam" ? { email: `${profileId}@example.com`, scopes: [] } : null, connectors: {} }),
    setConnectors: async (profileId, connectors) => ({ profileId, connectors }),
    startConnect: (profileId, origin) => ({ profileId, origin }),
    finishPasted: async () => ({}),
    disconnect: async (profileId) => { calls.push(["disconnect", profileId]); return { revoked: true }; },
    completeConnect: async ({ profileId }) => { calls.push(["complete", profileId]); return {}; },
  };
  const tools = {
    available: () => [],
    call: async (profileId, name, args, { agent }) => { calls.push(["call", profileId, name, agent]); return { status: "done", result: {} }; },
    list: (profileId) => [{ id: "gapr-1", profileId }],
    decide: async (profileId, id, approve) => { calls.push(["decide", profileId, id, approve]); return { id, status: approve ? "done" : "denied" }; },
    wait: async (profileId, id) => ({ id, profileId }),
  };
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { Object.assign(request, CALLERS[request.headers["x-test-caller"]]); next(); });
  app.get("/api/google/oauth/callback", googleCallback({ connect }));
  app.use(googleRoutes({ connect, tools, store: { get: (id) => SESSIONS[id] || null } }));
  const listening = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  t.after(() => listening.close());
  const call = async (caller, method, url, body, headers = {}) => {
    const response = await fetch(`http://127.0.0.1:${listening.address().port}${url}`, { method, headers: { "content-type": "application/json", "x-test-caller": caller, ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json().catch(() => null) };
  };
  return { call, calls };
}

test("linking and approving stay with the signed-in member, never an agent, a token or the machine key", async (t) => {
  const { call, calls } = await server(t);
  assert.equal((await call("alex", "GET", "/api/google/status")).status, 200);
  for (const caller of ["alex-agent", "mcp-token", "master"]) {
    assert.equal((await call(caller, "POST", "/api/google/approvals/gapr-1/approve")).status, 403, caller);
    assert.equal((await call(caller, "POST", "/api/google/connect")).status, 403, caller);
    assert.equal((await call(caller, "DELETE", "/api/google/account")).status, 403, caller);
  }
  assert.equal((await call("alex", "POST", "/api/google/approvals/gapr-1/approve", null, { "x-noyau-caller": "agent-alex" })).status, 403, "an agent posing with the member's cookie");
  assert.equal((await call("alex", "POST", "/api/google/approvals/gapr-1/deny")).data.approval.status, "denied");
  assert.deepEqual(calls.filter(([kind]) => kind === "decide"), [["decide", "alex", "gapr-1", false]]);
});

test("an agent's tool call uses its owner's account only", async (t) => {
  const { call, calls } = await server(t);
  await call("alex-agent", "POST", "/api/google/tools/gmail_search", { arguments: { query: "x" } });
  assert.deepEqual(calls.at(-1), ["call", "alex", "gmail_search", { id: "agent-alex", name: "Writer" }]);
  assert.equal((await call("alex", "POST", "/api/google/tools/gmail_search", { arguments: {} }, { "x-noyau-caller": "agent-sam" })).status, 403, "another member's agent");
  // Under the machine key, the named agent's owner decides whose account it is.
  await call("master", "POST", "/api/google/tools/gmail_search", { arguments: {} }, { "x-noyau-caller": "agent-sam" });
  assert.deepEqual(calls.at(-1), ["call", "sam", "gmail_search", { id: "agent-sam", name: "Sam's agent" }]);
  await call("mcp-token", "POST", "/api/google/tools/drive_search", { arguments: {} });
  assert.deepEqual(calls.at(-1), ["call", "alex", "drive_search", { id: null, name: "MCP · Laptop" }]);
});

test("the OAuth callback finishes from its state and reports to the opener", async (t) => {
  const { call, calls } = await server(t);
  const response = await call("nobody", "GET", "/api/google/oauth/callback?state=s&code=c");
  assert.equal(response.status, 200);
  assert.deepEqual(calls.at(-1), ["complete", undefined], "the state, not the cookie, names the member");
  assert.equal((await call("alex", "GET", "/api/google/oauth/callback?error=access_denied")).status, 400);
});

test("agent tokens and API tokens reach the tools, not the account or the approvals", () => {
  assert.ok(agentRouteAllowed("POST", "/api/google/tools/gmail_search"));
  assert.ok(agentRouteAllowed("GET", "/api/google/calls/gapr-1"));
  for (const [method, url] of [["POST", "/api/google/approvals/gapr-1/approve"], ["GET", "/api/google/status"], ["POST", "/api/google/connect"], ["DELETE", "/api/google/account"]]) {
    assert.equal(agentRouteAllowed(method, url), false, url);
    assert.equal(apiTokenAllows({ method, url, scope: "full" }), false, url);
  }
  assert.ok(apiTokenAllows({ method: "POST", url: "/api/google/tools/gmail_send", scope: "agents" }));
  assert.equal(apiTokenAllows({ method: "POST", url: "/api/google/tools/gmail_send", scope: "read" }), false);
});
