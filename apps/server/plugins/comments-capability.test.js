// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { PERMISSIONS, validateManifest } from "../../../packages/shared/plugin-manifest.js";
import { CommentService } from "../comments/comment-service.js";
import { agentCommentRoutes, commentRoutes } from "../routes/comments.js";
import { authenticatePluginRequest, createPluginApiTokens, pluginLoopbackHeaders, pluginRouteAllowed } from "./api-token.js";
import { runNoyauCall } from "./capabilities.js";

const PROJECT_A = "project-alpha-111111";
const PROJECT_B = "project-beta-222222";
const OWNER_A = "profile-a";
const OWNER_B = "profile-b";

async function startPluginBridgeHarness(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-plugin-comments-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const owners = new Map([[PROJECT_A, OWNER_A], [PROJECT_B, OWNER_B]]);
  const pausedState = new Map([[PROJECT_A, false], [PROJECT_B, false]]);
  const sentCalls = [];
  const fakeYt = {
    status: () => ({ connected: true, channelId: "UC1", handle: "acme", title: "Acme", updatedAt: Date.now() }),
    send: async (args) => { sentCalls.push(args); return { status: "sent", commentId: "yt_1", commentUrl: `https://www.youtube.com/watch?v=${args.videoId}&lc=yt_1` }; },
  };
  const comments = new CommentService({
    file: path.join(dir, "comments.json"),
    senders: { youtube: fakeYt },
    deps: {
      runStatus: (id) => (pausedState.get(id) ? "paused" : "active"),
      setPaused: async (id, paused) => { pausedState.set(id, Boolean(paused)); return paused ? "paused" : "active"; },
      productName: () => "Acme",
    },
  });
  await comments.load();

  const tokens = createPluginApiTokens();
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    const auth = authenticatePluginRequest(req, tokens);
    if (auth?.denied) return res.status(401).json({ error: "Invalid plugin token." });
    if (auth) {
      req.pluginApiId = auth.pluginId;
      req.profile = { id: auth.profileId, name: auth.profileId === OWNER_A ? "Ana" : "Ben" };
      return next();
    }
    const as = req.headers["x-test-actor"];
    if (as === "agent-a") { req.agentSessionId = "s1"; req.profile = { id: OWNER_A, name: "Comments" }; }
    else if (as === "api-a") { req.apiTokenId = "t1"; req.profile = { id: OWNER_A, name: "Ana" }; }
    else if (as === "owner-a") req.profile = { id: OWNER_A, name: "Ana" };
    else if (as === "owner-b") req.profile = { id: OWNER_B, name: "Ben" };
    next();
  });

  app.use("/api/agent/comments", agentCommentRoutes({
    comments,
    callerProject: () => ({ projectId: PROJECT_A, agentId: "s1", name: "Comments" }),
  }));
  app.use("/api", commentRoutes({
    comments,
    readProject: (req) => {
      if (owners.get(req.params.id) !== req.profile?.id) throw Object.assign(new Error("Project not found."), { statusCode: 403 });
      return req.params.id;
    },
    ownerProject: (req) => {
      if (owners.get(req.params.id) !== req.profile?.id) throw Object.assign(new Error("Owner only."), { statusCode: 403 });
      return req.params.id;
    },
  }));

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const noyauApi = ({ pluginId, profileId, name }) => async (method, apiPath, body) => {
    const headers = pluginLoopbackHeaders(tokens, { pluginId, profileId, pluginName: name, method, path: apiPath });
    const res = await fetch(`${baseUrl}${apiPath}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(json.error || `HTTP ${res.status}`), { statusCode: res.status, code: json.code });
    return json;
  };

  const invokePlugin = ({ pluginId = "noyau-social", profileId = OWNER_A, interactive = true, granted = ["projects:comments"] }, name, args) =>
    runNoyauCall({ pluginId, pluginName: "Social", profileId, interactive, granted, notify: async () => null, noyauApi }, { name, args });

  const directCall = async (actor, method, pathname, body) => {
    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers: { "content-type": "application/json", "x-test-actor": actor },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };

  return { invokePlugin, directCall, sentCalls, tokens };
}

test("projects:comments permission is valid, label states send/mode powers, SDK is 0.13.0, and allowlist excludes credentials and agent routes", async () => {
  const checked = validateManifest({
    manifestVersion: 1, id: "social-test", name: "Social Test", version: "0.6.0", description: "Test plugin",
    author: { name: "Noyau" }, license: "MIT", noyau: ">=0.364.0", permissions: ["projects:comments"], server: "server.js",
  });
  assert.deepEqual(checked.errors, []);
  assert.match(PERMISSIONS["projects:comments"].label, /send comments/i);
  assert.match(PERMISSIONS["projects:comments"].label, /limits and modes/i);
  const sdkPkg = JSON.parse(await fs.readFile(new URL("../../../packages/plugin-sdk/package.json", import.meta.url), "utf8"));
  assert.equal(sdkPkg.version, "0.13.0");
  assert.equal(pluginRouteAllowed("GET", `/api/projects/${PROJECT_A}/comments`), true);
  assert.equal(pluginRouteAllowed("PUT", `/api/projects/${PROJECT_A}/comments/networks/youtube`), true);
  assert.equal(pluginRouteAllowed("POST", `/api/projects/${PROJECT_A}/comments/pause`), true);
  assert.equal(pluginRouteAllowed("POST", `/api/projects/${PROJECT_A}/comments/cards/cc_0123456789ab/send`), true);
  // Secrets/senders, agent routes and path traversal are strictly forbidden for plugin tokens!
  assert.equal(pluginRouteAllowed("PUT", `/api/projects/${PROJECT_A}/comments/senders/youtube`), false);
  assert.equal(pluginRouteAllowed("DELETE", `/api/projects/${PROJECT_A}/comments/senders/youtube`), false);
  assert.equal(pluginRouteAllowed("POST", "/api/agent/comments/cards"), false);
  assert.equal(pluginRouteAllowed("GET", `/api/projects/${PROJECT_A}/comments/../../sessions`), false);
});

test("projects:comments HTTP adversarial boundaries: missing permission, non-interactive schedule/tool, wrong project, numbers, forbidden modes", async (t) => {
  const { invokePlugin, directCall, sentCalls } = await startPluginBridgeHarness(t);

  // 1. Missing permission -> 403 permission-denied on both read and write.
  await assert.rejects(
    invokePlugin({ granted: ["projects:read"], interactive: true }, "comments.view", { projectId: PROJECT_A }),
    (err) => err.statusCode === 403 && err.code === "permission-denied",
  );
  await assert.rejects(
    invokePlugin({ granted: ["projects:read"], interactive: true }, "comments.setPaused", { projectId: PROJECT_A, paused: true }),
    (err) => err.statusCode === 403 && err.code === "permission-denied",
  );

  // 2. Non-interactive context (background schedule, MCP tool, paired device, API token) -> 403 interactive-only on ALL writes!
  for (const [name, args] of [
    ["comments.setNetwork", { projectId: PROJECT_A, network: "youtube", isOn: true, handle: "acme" }],
    ["comments.resumeNetwork", { projectId: PROJECT_A, network: "youtube" }],
    ["comments.setPaused", { projectId: PROJECT_A, paused: true }],
    ["comments.editCard", { projectId: PROJECT_A, cardId: "cc_0123456789ab", text: "Edited text here." }],
    ["comments.openCard", { projectId: PROJECT_A, cardId: "cc_0123456789ab" }],
    ["comments.sendCard", { projectId: PROJECT_A, cardId: "cc_0123456789ab" }],
    ["comments.settleCard", { projectId: PROJECT_A, cardId: "cc_0123456789ab", outcome: "sent" }],
    ["comments.skipCard", { projectId: PROJECT_A, cardId: "cc_0123456789ab" }],
  ]) {
    await assert.rejects(
      invokePlugin({ interactive: false }, name, args),
      (err) => err.statusCode === 403 && err.code === "interactive-only",
      `${name} must refuse non-interactive calls`,
    );
  }

  // 3. Direct agent token or API token hitting /pause -> 403!
  assert.equal((await directCall("agent-a", "POST", `/api/projects/${PROJECT_A}/comments/pause`, { paused: true })).status, 403);
  assert.equal((await directCall("api-a", "POST", `/api/projects/${PROJECT_A}/comments/pause`, { paused: true })).status, 403);

  // 4. Cross-project / cross-owner access -> 403!
  await assert.rejects(
    invokePlugin({ profileId: OWNER_B, interactive: true }, "comments.view", { projectId: PROJECT_A }),
    (err) => err.statusCode === 403,
  );
  await assert.rejects(
    invokePlugin({ profileId: OWNER_B, interactive: true }, "comments.setNetwork", { projectId: PROJECT_A, network: "youtube", isOn: true, handle: "hijack" }),
    (err) => err.statusCode === 403,
  );

  // 5. Invalid numbers & forbidden modes still enforced by core even from an authorized interactive plugin!
  await assert.rejects(
    invokePlugin({ interactive: true }, "comments.setNetwork", { projectId: PROJECT_A, network: "youtube", isOn: true, handle: "acme", dailyMax: 0 }),
    (err) => err.statusCode === 400,
  );
  await assert.rejects(
    invokePlugin({ interactive: true }, "comments.setNetwork", { projectId: PROJECT_A, network: "linkedin", isOn: true, handle: "acme", ownAnswersOn: true }),
    (err) => err.statusCode === 403 && err.code === "modeNotOffered",
  );

  // 5b. BLOCKING: A plugin CANNOT give new risk or automatic consent even from an interactive route!
  for (const attempt of [
    { projectId: PROJECT_A, network: "youtube", isOn: true, handle: "acme", mode: "auto", confirmConsent: true },
    { projectId: PROJECT_A, network: "instagram", isOn: true, handle: "acme", mode: "browserAuto", confirmRisk: true },
    { projectId: PROJECT_A, network: "instagram", isOn: true, handle: "acme", mode: "browser", confirmRisk: true },
    { projectId: PROJECT_A, network: "youtube", isOn: false, ownAnswersOn: true, handle: "acme", ownMode: "auto", confirmOwnConsent: true },
  ]) {
    await assert.rejects(
      invokePlugin({ interactive: true }, "comments.setNetwork", attempt),
      (err) => err.statusCode === 403 && err.code === "consentInNoyau",
      `plugin must not grant consent for ${attempt.network} ${attempt.mode || attempt.ownMode}`,
    );
  }

  // 6. Legitimate interactive owner actions through the plugin bridge work end-to-end!
  const net = await invokePlugin({ interactive: true }, "comments.setNetwork", { projectId: PROJECT_A, network: "youtube", isOn: true, handle: "acme", mode: "tap", dailyMax: 3 });
  assert.equal(net.networks.find((n) => n.id === "youtube").dailyMax, 3);

  await directCall("agent-a", "POST", "/api/agent/comments/rounds", {});
  const proposed = await directCall("agent-a", "POST", "/api/agent/comments/cards", {
    network: "youtube", url: "https://www.youtube.com/watch?v=vidBridge1", author: "creator",
    title: "Build caching tips", publishedAt: new Date(Date.now() - 3_600_000).toISOString(),
    score: 88, reason: "Relevant caching question.", text: "Splitting build caches per worktree stopped every lock contention issue for us.",
  });
  assert.equal(proposed.status, 200);
  const cardId = proposed.json.id;

  const edited = await invokePlugin({ interactive: true }, "comments.editCard", { projectId: PROJECT_A, cardId, text: "Splitting the build cache per worktree stopped lock contention on our CI." });
  assert.equal(edited.queue[0].isEdited, true);

  const sent = await invokePlugin({ interactive: true }, "comments.sendCard", { projectId: PROJECT_A, cardId });
  assert.equal(sent.queue.length, 0);
  assert.equal(sentCalls.length, 1);

  const log = await invokePlugin({ interactive: true }, "comments.log", { projectId: PROJECT_A, limit: 20 });
  assert.equal(log.items[0].status, "sent");

  // Pause & resume through plugin bridge
  const paused = await invokePlugin({ interactive: true }, "comments.setPaused", { projectId: PROJECT_A, paused: true });
  assert.equal(paused.runStatus, "paused");
  const resumed = await invokePlugin({ interactive: true }, "comments.setPaused", { projectId: PROJECT_A, paused: false });
  assert.equal(resumed.runStatus, "active");
});

test("an automatic network: a plugin never takes the number above the advice, nor by turning it off and on; the person does in Noyau", async (t) => {
  const { invokePlugin, directCall } = await startPluginBridgeHarness(t);
  const path = `/api/projects/${PROJECT_A}/comments/networks/youtube`;
  const viaPlugin = (args) => invokePlugin({}, "comments.setNetwork", { projectId: PROJECT_A, network: "youtube", ...args });
  const needsNoyau = (err) => err.statusCode === 403 && err.code === "consentInNoyau";
  assert.equal((await directCall("owner-a", "PUT", path, { isOn: true, handle: "acme", mode: "auto", confirmConsent: true, ownAnswersOn: true, ownMode: "auto", confirmOwnConsent: true })).status, 200);
  await viaPlugin({ dailyMax: 3, ownDailyMax: 50 });
  await assert.rejects(viaPlugin({ dailyMax: 4, confirmConsent: true }), needsNoyau);
  await assert.rejects(viaPlugin({ ownDailyMax: 5000, confirmOwnConsent: true }), needsNoyau);
  await viaPlugin({ isOn: false, dailyMax: 4000 });
  await assert.rejects(viaPlugin({ isOn: true, confirmConsent: true }), needsNoyau);
  // Agents and API tokens cannot raise it either, on any mode.
  for (const actor of ["agent-a", "api-a", "owner-b"]) assert.equal((await directCall(actor, "PUT", path, { dailyMax: 9 })).status, 403, actor);
  const raised = await directCall("owner-a", "PUT", path, { isOn: true, dailyMax: 25, ownDailyMax: 80 });
  assert.deepEqual([raised.status, raised.json.networks[0].dailyMax, raised.json.networks[0].ownDailyMax], [200, 25, 80]);
  await viaPlugin({ mode: "tap", ownMode: "copy" });
});
