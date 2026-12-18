// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import express from "express";
import { gitRoutes } from "../git-routes.js";
import { PrReviewService } from "../pr-review.js";
import { GITHUB_WEBHOOK_PATH, prReviewSettingsRoutes, prReviewWebhookRoutes } from "./pr-review.js";

const memoryStore = () => {
  const data = Object.create(null);
  return { load: async () => {}, get: (key) => data[key] ?? null, all: () => data, set: async (key, value) => { data[key] = value; }, remove: async (key) => { delete data[key]; } };
};
const box = { seal: (value) => `sealed:${value}`, open: (value) => String(value).replace(/^sealed:/, "") };
const PATCH = "diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1,1 +1,2 @@\n x\n+y";

async function serve() {
  const projects = new Map([
    ["p1", { profileId: "owner", gitRemote: { provider: "github", repo: "acme/shop", host: "github.com", profileId: "owner" } }],
    ["p2", { profileId: "owner", name: "local only" }],
  ]);
  const posted = [];
  const api = {
    kind: "github",
    collaboratorPermission: async () => "write",
    prDetail: async () => ({ state: "OPEN", title: "T", body: "B", base: "main", head: "f", headOid: "c".repeat(40) }),
    prDiff: async () => ({ files: [{ path: "a.js", patch: PATCH }] }),
    review: async (_repo, number, payload) => { posted.push({ number, ...payload }); return { url: "https://github.com/acme/shop/pull/3#r" }; },
    comment: async () => {},
  };
  const service = new PrReviewService({
    store: memoryStore(), box,
    projects: () => [...projects].map(([id, project]) => ({ id, ...project })),
    forgeFor: () => ({ api, repo: "acme/shop" }),
    engines: async () => ["claude"],
    run: async () => "{\"verdict\":\"approve\",\"summary\":\"Fine.\",\"findings\":[]}",
  });
  const app = express();
  app.use(GITHUB_WEBHOOK_PATH, prReviewWebhookRoutes({ service }));
  app.use(express.json());
  app.use((request, _response, next) => {
    const who = request.headers["x-test-profile"];
    request.profile = who ? { id: who } : null;
    if (request.headers["x-test-agent"]) request.agentSessionId = "s-agent";
    next();
  });
  app.use(prReviewSettingsRoutes({ service, projects, projectVisible: (profileId) => ["owner", "member"].includes(profileId), engines: async () => ["claude:acc", "codex"] }));
  app.use("/api/sessions", gitRoutes({
    session: (request) => ({ cwd: "/work", projectId: request.params.id === "s1" ? "p1" : null }),
    links: null, prReview: service, projectOf: (id) => projects.get(id),
    provider: async (request) => (request.profile?.id === "owner" ? { kind: "github", label: "GitHub", repo: "acme/shop", login: "owner-login", api } : { kind: "github", label: "GitHub", denied: true }),
  }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = await new Promise((resolve) => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
  const call = async (method, path, { profile = "owner", body, headers = {}, raw = null } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: { ...(profile ? { "x-test-profile": profile } : {}), ...(body || raw ? { "content-type": "application/json" } : {}), ...headers },
      body: raw ?? (body ? JSON.stringify(body) : undefined),
    });
    return { status: response.status, body: await response.json() };
  };
  return { call, service, posted, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("settings: only the owner of the project's GitHub account reads and changes them", async () => {
  const api = await serve();
  try {
    assert.equal((await api.call("GET", "/api/projects/p1/pr-review", { profile: "stranger" })).status, 404);
    const member = await api.call("GET", "/api/projects/p1/pr-review", { profile: "member" });
    assert.equal(member.body.eligible, false);
    assert.equal(member.body.webhook, undefined, "the secret never reaches someone else");
    assert.equal((await api.call("PUT", "/api/projects/p1/pr-review", { profile: "member", body: { enabled: true } })).status, 403);
    assert.equal((await api.call("PUT", "/api/projects/p1/pr-review", { headers: { "x-test-agent": "1" }, body: { enabled: true } })).status, 403);
    assert.match((await api.call("GET", "/api/projects/p2/pr-review")).body.reason, /GitHub repository/);

    const off = await api.call("GET", "/api/projects/p1/pr-review");
    assert.deepEqual(off.body.settings, { enabled: false, engine: null, model: null });
    assert.deepEqual(off.body.engines.map((item) => item.id), ["claude", "codex"]);
    const on = await api.call("PUT", "/api/projects/p1/pr-review", { body: { enabled: true, engine: "codex" } });
    assert.deepEqual(on.body.settings, { enabled: true, engine: "codex", model: null });
    assert.match(on.body.webhook.secret, /^[\w-]{32}$/);
    assert.equal(on.body.webhook.path, "/api/webhooks/github");
    const kept = await api.call("PUT", "/api/projects/p1/pr-review", { body: { enabled: false } });
    assert.equal(kept.body.settings.engine, "codex", "a partial change keeps the other fields");
    const rotated = await api.call("POST", "/api/projects/p1/pr-review/secret");
    assert.notEqual(rotated.body.webhook.secret, on.body.webhook.secret);
  } finally { await api.close(); }
});

test("webhook route: raw body signed with the project's secret, answered before any session", async () => {
  const api = await serve();
  try {
    await api.service.saveSettings("p1", { enabled: true });
    const raw = JSON.stringify({ action: "created", issue: { number: 3, pull_request: {} }, comment: { id: 1, body: "@noyau", author_association: "OWNER", user: { login: "dev", type: "User" } }, repository: { full_name: "acme/shop", html_url: "https://github.com/acme/shop" } });
    const signature = `sha256=${crypto.createHmac("sha256", api.service.secret("p1")).update(raw).digest("hex")}`;
    assert.equal((await api.call("POST", GITHUB_WEBHOOK_PATH, { profile: null, raw, headers: { "x-github-event": "issue_comment", "x-hub-signature-256": "sha256=00" } })).status, 401);
    const accepted = await api.call("POST", GITHUB_WEBHOOK_PATH, { profile: null, raw, headers: { "x-github-event": "issue_comment", "x-github-delivery": "d1", "x-hub-signature-256": signature } });
    assert.deepEqual(accepted, { status: 202, body: { status: "accepted" } });
    await Promise.all([...api.service.running.values()]);
    assert.equal(api.posted.length, 1);
  } finally { await api.close(); }
});

test("Review this PR: the account owner starts it, a second press on the same head posts nothing new", async () => {
  const api = await serve();
  try {
    assert.equal((await api.call("POST", "/api/sessions/s1/git/prs/3/noyau-review", { profile: "member" })).status, 403);
    const first = await api.call("POST", "/api/sessions/s1/git/prs/3/noyau-review");
    assert.equal(first.status, 200);
    await Promise.all([...api.service.running.values()]);
    const status = await api.call("GET", "/api/sessions/s1/git/prs/3/noyau-review");
    assert.equal(status.body.running, false);
    assert.equal(status.body.review.state, "posted");
    assert.equal(status.body.review.url, "https://github.com/acme/shop/pull/3#r");
    const again = await api.call("POST", "/api/sessions/s1/git/prs/3/noyau-review");
    assert.equal(again.body.duplicate, true);
    assert.equal(api.posted.length, 1);
    assert.equal((await api.call("POST", "/api/sessions/s1/git/prs/0/noyau-review")).status, 400);
  } finally { await api.close(); }
});
