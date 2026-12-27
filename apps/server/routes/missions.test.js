// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { agentRouteAllowed } from "../agent-route-policy.js";
import { createProjectAccess } from "../project-access.js";
import { TrackingService } from "../tracking-service.js";
import { missionRoutes } from "./missions.js";

const store = (data) => ({ all: () => data, get: (id) => data[id] || null });

async function setup(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "missions-"));
  const trackingService = new TrackingService({ dir });
  const projects = {
    atlas: { name: "Atlas", profileId: "alex", sharing: { mode: "users", users: [{ id: "sam", access: "read" }] } },
    orbit: { name: "Orbit", profileId: "alex" },
  };
  const sessions = {
    "s-nova": { agentId: "nova", projectId: "atlas", profileId: "alex" },
    // Shared with kim alone: that does not open the project it works in.
    "s-solo": { agentId: "solo", projectId: "atlas", profileId: "alex", sharing: { mode: "users", users: [{ id: "kim", access: "write" }] } },
  };
  const ids = ["alex", "sam", "kim"];
  const profiles = { list: () => ids.map((id) => ({ id })), isActive: (id) => ids.includes(id), can: () => false };
  const access = createProjectAccess({ projects: store(projects), sessions: store(sessions), profiles, primaryProfileId: () => "alex", sandboxed: () => false });
  const step = (board, feature, status, more = {}, meta = { agentId: "nova", agentName: "Nova" }, project = "atlas") => trackingService.setFeature(project, board, feature, { status, ...more }, meta);
  await step("checkout", "Pay by card", "done", { test: "npm test" });
  await step("checkout", "Refunds", "blocked", { question: "Refund the fee too?", choices: ["Yes", "No"] });
  await step("search", "Index the catalogue", "inProgress");
  await step("emails", "Receipts", "done", { commit: "abcdef12" });
  await step("cleanup", "Remove the old form", "planned", {}, { agentId: "gone", agentName: "Vega" });
  await step("secret", "Rotate the keys", "blocked", { question: "Now?" }, { agentId: "nova" }, "orbit");
  await trackingService.setKpi("atlas", "figures", { key: "users", label: "Users", value: 3 }, {});

  const app = express();
  app.use((request, response, next) => { request.profile = { id: request.headers["x-profile"] }; next(); });
  app.use(missionRoutes({ ...access, sessions: store(sessions), trackingService }));
  const server = app.listen(0);
  t.after(async () => { server.close(); await rm(dir, { recursive: true, force: true }); });
  const get = async (profile, url = "/api/missions") => (await fetch(`http://127.0.0.1:${server.address().port}${url}`, { headers: { "x-profile": profile } })).json();
  return { get, trackingService };
}

const byBoard = (body) => Object.fromEntries(body.missions.map((mission) => [mission.boardId, mission]));

test("lists every board with steps, whether its agent runs or not", async (t) => {
  const { get } = await setup(t);
  const boards = byBoard(await get("alex"));
  assert.deepEqual(Object.keys(boards).sort(), ["checkout", "cleanup", "emails", "search", "secret"]);
  assert.equal(boards.checkout.projectName, "Atlas");
  assert.equal(boards.checkout.done, 1);
  assert.equal(boards.checkout.total, 2);
  assert.equal(boards.checkout.sessionId, "s-nova");
  assert.equal(boards.search.sessionId, "s-nova");
  assert.deepEqual([boards.cleanup.agentName, boards.cleanup.sessionId, boards.cleanup.isRunning], ["Vega", null, false]);
});

test("a board is seen only with access to its project, and answered only with write access", async (t) => {
  const { get } = await setup(t);
  const sam = byBoard(await get("sam"));
  assert.deepEqual(Object.keys(sam).sort(), ["checkout", "cleanup", "emails", "search"]);
  assert.equal(sam.checkout.canAnswer, false);
  assert.deepEqual((await get("kim")).missions, [], "a shared agent does not open its project's boards");
  assert.equal((await get("alex", "/api/missions/attention")).questions, 2);
  assert.equal((await get("sam", "/api/missions/attention")).questions, 0, "a reader has nothing to answer");
  assert.equal((await get("kim", "/api/missions/attention")).questions, 0);
});

test("an answered question leaves the count and the list follows the board", async (t) => {
  const { get, trackingService } = await setup(t);
  assert.equal((await get("alex", "/api/missions/attention")).questions, 2);
  await trackingService.answerFeature("atlas", "checkout", byBoard(await get("alex")).checkout.features[1].id, "Yes");
  assert.equal((await get("alex", "/api/missions/attention")).questions, 1);
  assert.equal(byBoard(await get("alex")).checkout.blocked, 0);
});

test("agent tokens do not reach the list", () => {
  assert.equal(agentRouteAllowed("GET", "/api/missions"), false);
  assert.equal(agentRouteAllowed("GET", "/api/missions/attention"), false);
});
